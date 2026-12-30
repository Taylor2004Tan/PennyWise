from dataclasses import dataclass
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.session import get_db
from app.models.entities import User

bearer_scheme = HTTPBearer(auto_error=False)

_jwks_client_cache: dict[str, PyJWKClient] = {}


@dataclass(frozen=True)
class AuthenticatedIdentity:
    user_id: UUID
    email: str
    full_name: str = ""


def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    client = _jwks_client_cache.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_jwk_set=True, lifespan=3600)
        _jwks_client_cache[jwks_url] = client
    return client


def decode_supabase_jwt(token: str) -> AuthenticatedIdentity:
    """
    Verify a Supabase Auth JWT.
    Supports both modern asymmetric JWT Signing Keys (ES256/RS256 via JWKS)
    and legacy symmetric HS256 JWT secrets.
    """
    settings = get_settings()
    if not settings.supabase_url and not settings.supabase_jwt_secret:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication is not configured on the server (set SUPABASE_URL).",
        )

    try:
        header = jwt.get_unverified_header(token)
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token header.",
        ) from exc

    alg = header.get("alg", "")
    decode_options = {"require": ["exp", "sub"]}

    try:
        if alg in {"ES256", "RS256"} and settings.supabase_jwks_url:
            client = _get_jwks_client(settings.supabase_jwks_url)
            signing_key = client.get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=[alg],
                audience="authenticated",
                options=decode_options,
            )
        elif alg == "HS256" and settings.supabase_jwt_secret:
            payload = jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
                options=decode_options,
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Unsupported or unconfigured token algorithm: {alg}",
            )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session has expired. Please sign in again.",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication credentials.",
        ) from exc
    except Exception as exc:  # pragma: no cover - network/JWKS outage guard
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unable to verify authentication token.",
        ) from exc

    sub = payload.get("sub")
    if not sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token is missing subject identifier.",
        )

    try:
        user_id = UUID(str(sub))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token subject is not a valid UUID.",
        ) from exc

    user_meta = payload.get("user_metadata") or {}
    return AuthenticatedIdentity(
        user_id=user_id,
        email=str(payload.get("email") or ""),
        full_name=str(user_meta.get("full_name") or ""),
    )


def get_current_identity(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> AuthenticatedIdentity:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return decode_supabase_jwt(credentials.credentials)


def get_current_user(
    identity: Annotated[AuthenticatedIdentity, Depends(get_current_identity)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    """Fetch the authenticated user's profile row, provisioning it if absent."""
    user = db.get(User, identity.user_id)
    if user is None:
        user = User(
            id=identity.user_id,
            email=identity.email or f"{identity.user_id}@placeholder.local",
            full_name=identity.full_name,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    return user
