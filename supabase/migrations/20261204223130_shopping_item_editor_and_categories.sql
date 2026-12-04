-- Free items have their own family category; catalog items use their catalog category.
alter table public.shopping_list_items add column category_id uuid,
 add constraint shopping_item_category_fk foreign key(category_id,household_id)
 references public.categories(id,household_id) on delete set null(category_id);
create index shopping_item_category on public.shopping_list_items(category_id,household_id) where category_id is not null;

insert into public.categories(household_id,name,sort_order)
 select h.id,'Dolci',coalesce((select max(c.sort_order)+1 from public.categories c where c.household_id=h.id and c.sort_order<999),0)
 from public.households h where not exists(select 1 from public.categories c where c.household_id=h.id and lower(btrim(c.name))='dolci');
create function private.seed_household_dolci() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into public.categories(household_id,name,sort_order) values(new.id,'Dolci',0) on conflict(household_id,name) do nothing; return new; end $$;
revoke all on function private.seed_household_dolci() from public,anon,authenticated;
create trigger seed_household_dolci after insert on public.households for each row execute function private.seed_household_dolci();

create function private.save_shopping_item(p_list uuid,p_name text,p_quantity numeric,p_unit text,p_generic uuid,p_specific uuid,
 p_brand text,p_package_quantity numeric,p_package_unit text,p_variant text,p_category uuid,p_item uuid,p_version integer,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare l public.shopping_lists; old_item public.shopping_list_items; draft public.shopping_list_items;
 result uuid; old_total numeric; factor numeric; old_dimension text; new_dimension text; canonical_name text;
begin
 select * into l from public.shopping_lists where id=p_list for update;
 if auth.uid() is null or l.id is null or not private.is_member(l.household_id) then raise exception 'Accesso negato' using errcode='42501'; end if;
 if p_item is not null then
  select * into old_item from public.shopping_list_items where id=p_item and household_id=l.household_id and list_id=p_list and archived_at is null for update;
  if old_item.id is null then raise exception 'Accesso negato' using errcode='42501'; end if;
  if p_version is null or l.version<>p_version then raise exception 'Lista modificata: ricarica'; end if;
 end if;
 if p_quantity is null or p_quantity::text in ('NaN','Infinity','-Infinity') or round(p_quantity,3)<=0 or p_quantity>99999999999.999
  or p_unit is null or p_unit not in ('g','kg','ml','L','pz','conf') then raise exception 'Quantità non valida'; end if;
 if p_category is not null and (p_generic is not null or p_specific is not null or not exists(select 1 from public.categories where id=p_category and household_id=l.household_id)) then
  raise exception 'Categoria non valida'; end if;
 if p_generic is not null then
  select name into canonical_name from public.generic_products where id=p_generic and household_id=l.household_id;
  if canonical_name is null then raise exception 'Prodotto non valido'; end if;
  if nullif(btrim(p_brand),'') is not null and not exists(select 1 from public.specific_products where generic_product_id=p_generic and household_id=l.household_id and brand=btrim(p_brand)) then raise exception 'Marca non valida'; end if;
 elsif p_specific is not null then
  select name into canonical_name from public.specific_products where id=p_specific and household_id=l.household_id;
  if canonical_name is null then raise exception 'Prodotto non valido'; end if;
 end if;
 if (p_package_quantity is null)<>(p_package_unit is null) then raise exception 'Formato non valido'; end if;
 if p_package_quantity is not null and not exists(select 1 from public.specific_products where household_id=l.household_id and generic_product_id=p_generic
  and (nullif(btrim(p_brand),'') is null or brand=btrim(p_brand)) and (nullif(btrim(p_variant),'') is null or variant=btrim(p_variant))
  and package_quantity=p_package_quantity and package_unit=p_package_unit) then raise exception 'Formato non valido'; end if;
 result:=private.add_shopping_product_variant(p_list,coalesce(canonical_name,btrim(p_name)),round(p_quantity,3),p_unit,p_generic,p_specific,p_brand,p_package_quantity,p_package_unit,p_variant);
 update public.shopping_list_items set category_id=p_category,note=left(coalesce(p_note,''),2000) where id=result;
 if p_item is null then return result; end if;
 select * into draft from public.shopping_list_items where id=result;
 -- Preserve row identity and all recipe/plan origins. Redistribute the requested total
 -- with cumulative rounding so the sum remains exact, including many small contributions.
 select coalesce(sum(requested_quantity),0) into old_total from public.list_item_contributions where item_id=p_item;
 if old_item.unit<>p_unit and exists(select 1 from public.purchases where list_item_id=p_item) then
  old_dimension:=case when old_item.unit in ('g','kg') then 'mass' when old_item.unit in ('ml','L') then 'volume' else old_item.unit end;
  new_dimension:=case when p_unit in ('g','kg') then 'mass' when p_unit in ('ml','L') then 'volume' else p_unit end;
  if old_dimension<>new_dimension then raise exception 'Unità non compatibili con gli acquisti già registrati'; end if;
  factor:=(case when old_item.unit in ('kg','L') then 1000 else 1 end)::numeric/(case when p_unit in ('kg','L') then 1000 else 1 end);
  update public.purchases set quantity=quantity*factor,unit=p_unit where list_item_id=p_item;
 end if;
 if old_total>0 then
  with amounts as(select id,requested_quantity,sum(requested_quantity) over(order by id) running from public.list_item_contributions where item_id=p_item)
  update public.list_item_contributions c set requested_quantity=round(a.running*round(p_quantity,3)/old_total,3)-round((a.running-a.requested_quantity)*round(p_quantity,3)/old_total,3) from amounts a where c.id=a.id;
 else
  insert into public.list_item_contributions(household_id,item_id,origin_type,origin_id,requested_quantity) values(l.household_id,p_item,'manual',p_item,round(p_quantity,3))
   on conflict(item_id,origin_type,origin_id) do update set requested_quantity=excluded.requested_quantity;
 end if;
 update public.shopping_list_items set name=draft.name,unit=draft.unit,generic_product_id=draft.generic_product_id,specific_product_id=draft.specific_product_id,
 preferred_brand=draft.preferred_brand,preferred_variant=draft.preferred_variant,preferred_package_quantity=draft.preferred_package_quantity,
 preferred_package_unit=draft.preferred_package_unit,category_id=draft.category_id,note=draft.note where id=p_item;
 delete from public.shopping_list_items where id=result;
 return p_item;
end $$;
revoke all on function private.save_shopping_item(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function private.save_shopping_item(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text,uuid,uuid,integer,text) to authenticated;
create function public.save_shopping_item(p_list uuid,p_name text,p_quantity numeric,p_unit text,p_generic uuid default null,p_specific uuid default null,
 p_brand text default null,p_package_quantity numeric default null,p_package_unit text default null,p_variant text default null,p_category uuid default null,
 p_item uuid default null,p_version integer default null,p_note text default '') returns uuid language sql security invoker set search_path='' as $$
 select private.save_shopping_item(p_list,p_name,p_quantity,p_unit,p_generic,p_specific,p_brand,p_package_quantity,p_package_unit,p_variant,p_category,p_item,p_version,p_note);
$$;
revoke all on function public.save_shopping_item(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.save_shopping_item(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text,uuid,uuid,integer,text) to authenticated;
