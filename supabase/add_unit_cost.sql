-- Run once in the Supabase SQL Editor. Cost per unit (baht) and the previous
-- cost, shown on the "ยาคงเหลือในคลัง" page.
alter table medicines add column if not exists unit_cost numeric;
alter table medicines add column if not exists prev_unit_cost numeric;

-- เก็บราคาก่อนหน้าไว้เทียบ ▲▼: เมื่อ unit_cost เปลี่ยน ค่าเดิมจะย้ายมาที่ prev_unit_cost เอง
create or replace function keep_prev_unit_cost() returns trigger language plpgsql as $$
begin
  if old.unit_cost is not null
     and round(new.unit_cost, 2) is distinct from round(old.unit_cost, 2)
     and new.prev_unit_cost is not distinct from old.prev_unit_cost then
    new.prev_unit_cost := old.unit_cost;
  end if;
  return new;
end $$;

drop trigger if exists medicines_keep_prev_unit_cost on medicines;
create trigger medicines_keep_prev_unit_cost
  before update of unit_cost on medicines
  for each row execute function keep_prev_unit_cost();
