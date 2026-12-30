from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router as api_router
from app.api.voice_routes import router as voice_router
from app.api.receipt_routes import router as receipt_router
from app.api.phase4b_routes import router as phase4b_router
from app.core.config import get_settings

settings = get_settings()

app = FastAPI(
    title="PennyWise API",
    description=(
        "Personal finance management REST API for PennyWise (Phase 1). "
        "All monetary values use exact Decimal arithmetic (INR ₹). "
        "Dates are stored separately from UTC timestamps and displayed in Asia/Kolkata."
    ),
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    clean_errors = [
        {
            "field": ".".join(str(part) for part in err.get("loc", []) if part != "body"),
            "message": err.get("msg", "Invalid value"),
        }
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "detail": clean_errors[0]["message"] if clean_errors else "Validation error",
            "errors": clean_errors,
        },
    )


@app.exception_handler(ValueError)
async def value_error_handler(_request: Request, exc: ValueError):
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"detail": str(exc)},
    )


@app.get("/health", tags=["System"])
def health_check():
    return {
        "status": "ok",
        "service": "pennywise-api",
        "version": "1.0.0",
        "currency": "INR",
        "timezone": settings.app_timezone,
    }


app.include_router(api_router)
app.include_router(voice_router)
app.include_router(receipt_router)
app.include_router(phase4b_router)
