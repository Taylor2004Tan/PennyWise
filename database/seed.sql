-- ============================================================================
-- PennyWise — System Categories Seed (Safe for Production & Personal Use)
-- Personal financial records are intentionally NOT seeded here.
-- Idempotent: safe to run multiple times without creating duplicates.
-- ============================================================================

-- 14 Expense Categories
INSERT INTO public.categories (user_id, name, type, default_classification, icon, color, subcategories, is_system)
VALUES
  (NULL, 'Food & Dining',     'expense', 'want',               'utensils',       '#f97316', ARRAY['Restaurant', 'Cafe & Coffee', 'Street Food', 'Food Delivery', 'Tiffin / Mess', 'Snacks'], TRUE),
  (NULL, 'Groceries',         'expense', 'essential_need',     'shopping-basket','#22c55e', ARRAY['Vegetables & Fruits', 'Dairy & Bread', 'Staples & Grains', 'Household Supplies', 'Beverages & Snacks'], TRUE),
  (NULL, 'Transportation',    'expense', 'essential_need',     'car',            '#3b82f6', ARRAY['Metro / Bus / Train', 'Auto / Cab', 'Fuel', 'Parking & Tolls', 'Vehicle Maintenance'], TRUE),
  (NULL, 'Clothing',          'expense', 'want',               'shirt',          '#a855f7', ARRAY['Daily Wear', 'Workwear', 'Footwear', 'Accessories', 'Laundry & Tailoring'], TRUE),
  (NULL, 'Shopping',          'expense', 'want',               'shopping-bag',   '#ec4899', ARRAY['Electronics', 'Home & Kitchen', 'Books', 'Gifts', 'Online Deals'], TRUE),
  (NULL, 'Entertainment',     'expense', 'want',               'film',           '#e11d48', ARRAY['Movies', 'Events & Concerts', 'Games', 'Hobbies', 'Outings'], TRUE),
  (NULL, 'Bills & Utilities', 'expense', 'essential_need',     'zap',            '#eab308', ARRAY['Electricity', 'Water', 'LPG Gas', 'Broadband / Wi-Fi', 'Mobile Recharge', 'DTH'], TRUE),
  (NULL, 'Education',         'expense', 'essential_need',     'graduation-cap', '#06b6d4', ARRAY['Tuition / Fees', 'Online Courses', 'Books & Material', 'Exam Fees', 'Software Tools'], TRUE),
  (NULL, 'Healthcare',        'expense', 'essential_need',     'heart-pulse',    '#14b8a6', ARRAY['Doctor Visit', 'Medicines', 'Lab Tests', 'Health Insurance', 'Dental / Optical'], TRUE),
  (NULL, 'Personal Care',     'expense', 'non_essential_need', 'sparkles',       '#8b5cf6', ARRAY['Haircut / Salon', 'Skincare & Toiletries', 'Gym / Fitness', 'Wellness'], TRUE),
  (NULL, 'Travel',            'expense', 'want',               'plane',          '#0ea5e9', ARRAY['Flights / Trains', 'Hotels & Stay', 'Local Sightseeing', 'Trip Food', 'Luggage'], TRUE),
  (NULL, 'Housing & Rent',    'expense', 'essential_need',     'home',           '#6366f1', ARRAY['Monthly Rent', 'Maintenance', 'Brokerage / Deposit', 'Furniture & Repair', 'Maid / Cook'], TRUE),
  (NULL, 'Subscriptions',     'expense', 'non_essential_need', 'repeat',         '#f59e0b', ARRAY['Streaming', 'Music', 'Cloud Storage', 'News / Apps', 'AI / Dev Tools'], TRUE),
  (NULL, 'Miscellaneous',     'expense', 'non_essential_need', 'more-horizontal','#64748b', ARRAY['Bank Fees', 'Donations', 'Emergency', 'Uncategorized'], TRUE)
ON CONFLICT (type, lower(name)) WHERE user_id IS NULL DO NOTHING;

-- 6 Income Categories
INSERT INTO public.categories (user_id, name, type, default_classification, icon, color, subcategories, is_system)
VALUES
  (NULL, 'Salary',     'income', NULL, 'briefcase',   '#10b981', ARRAY['Monthly Salary', 'Bonus', 'Arrears'], TRUE),
  (NULL, 'Freelance',  'income', NULL, 'laptop',      '#34d399', ARRAY['Client Project', 'Consulting', 'Retainer'], TRUE),
  (NULL, 'Business',   'income', NULL, 'store',       '#059669', ARRAY['Sales', 'Commission', 'Profit Share'], TRUE),
  (NULL, 'Investment', 'income', NULL, 'trending-up', '#047857', ARRAY['Dividend', 'Interest', 'Capital Gains', 'Cashback'], TRUE),
  (NULL, 'Gift',       'income', NULL, 'gift',        '#6ee7b7', ARRAY['Family', 'Festival', 'Reimbursement'], TRUE),
  (NULL, 'Other',      'income', NULL, 'plus-circle', '#2dd4bf', ARRAY['Refund', 'Side Income', 'Misc'], TRUE)
ON CONFLICT (type, lower(name)) WHERE user_id IS NULL DO NOTHING;

-- ============================================================================
-- DEV-ONLY SAMPLE DATA (intentionally commented out)
-- To test with sample data in a throwaway dev user, replace <DEV_USER_UUID>,
-- run manually, and delete rows WHERE is_sample = TRUE when done.
-- ============================================================================
/*
INSERT INTO public.income (user_id, category_id, source, amount, received_date, notes, is_sample)
SELECT
  '<DEV_USER_UUID>'::uuid,
  c.id,
  'Sample Monthly Salary',
  50000.00,
  date_trunc('month', CURRENT_DATE)::date,
  'DEV ONLY sample record',
  TRUE
FROM public.categories c
WHERE c.type = 'income' AND c.name = 'Salary' AND c.is_system = TRUE;
*/
