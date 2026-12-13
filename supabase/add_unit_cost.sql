-- Run once in the Supabase SQL Editor. Cost per unit (baht), shown on the
-- "ยาคงเหลือในคลัง" page.
alter table medicines add column if not exists unit_cost numeric;
