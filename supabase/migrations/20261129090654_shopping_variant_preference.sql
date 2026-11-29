alter table public.shopping_list_items add column preferred_variant text
  check(preferred_variant is null or length(preferred_variant) between 1 and 2000);

create function private.add_shopping_product_variant(p_list uuid,p_name text,p_quantity numeric,p_unit text,
 p_generic uuid,p_specific uuid,p_brand text,p_package_quantity numeric,p_package_unit text,p_variant text)
returns uuid language plpgsql security definer set search_path='' as $$
declare h uuid; result uuid; wanted text:=nullif(btrim(p_variant),'');
begin
 select household_id into h from public.shopping_lists where id=p_list for update;
 if auth.uid() is null or h is null or not private.is_member(h) then raise exception 'Accesso negato' using errcode='42501'; end if;
 if wanted is not null and (p_generic is null or p_specific is not null or length(wanted)>2000 or not exists(
   select 1 from public.specific_products where household_id=h and generic_product_id=p_generic and variant=wanted
    and (nullif(btrim(p_brand),'') is null or brand=btrim(p_brand))
 )) then raise exception 'Quantità non valida: la variante non è disponibile per il prodotto e la marca scelti.'; end if;
 result:=private.add_shopping_product(p_list,p_name,p_quantity,p_unit,p_generic,p_specific,p_brand,p_package_quantity,p_package_unit);
 update public.shopping_list_items set preferred_variant=wanted where id=result and household_id=h;
 return result;
end $$;
revoke all on function private.add_shopping_product_variant(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text) from public,anon,authenticated;
grant execute on function private.add_shopping_product_variant(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text) to authenticated;
create function public.add_shopping_product_variant(p_list uuid,p_name text,p_quantity numeric,p_unit text,
 p_generic uuid default null,p_specific uuid default null,p_brand text default null,p_package_quantity numeric default null,p_package_unit text default null,p_variant text default null)
returns uuid language sql security invoker set search_path='' as $$
 select private.add_shopping_product_variant(p_list,p_name,p_quantity,p_unit,p_generic,p_specific,p_brand,p_package_quantity,p_package_unit,p_variant);
$$;
revoke all on function public.add_shopping_product_variant(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text) from public,anon,authenticated;
grant execute on function public.add_shopping_product_variant(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text) to authenticated;

-- Generic meal/recipe needs must not inherit a manually selected variant.
create or replace function public.apply_plan_diff(p_list uuid,p_plan uuid,p_version integer,p_rows jsonb,p_plan_version integer) returns void language plpgsql security definer set search_path='' as $$
declare l public.shopping_lists; row jsonb; item uuid; projected numeric; bought numeric; affected uuid[]; begin
  select * into l from public.shopping_lists where id=p_list for update;
  if not private.is_member(l.household_id) then raise exception 'Accesso negato'; end if;
  if l.version<>p_version then raise exception 'Lista modificata: ricalcola anteprima'; end if;
  perform 1 from public.meal_plans where id=p_plan and household_id=l.household_id and version=p_plan_version for update;
  if not found then raise exception 'Lista modificata: il piano è cambiato, ricalcola anteprima'; end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>500 then raise exception 'Diff non valido'; end if;
  select array_agg(item_id) into affected from public.list_item_contributions where origin_type='plan' and origin_id=p_plan and item_id in(select id from public.shopping_list_items where list_id=p_list);
  -- Remove only this plan, inside this transaction. A conflict rolls everything back.
  delete from public.list_item_contributions where origin_type='plan' and origin_id=p_plan and item_id in (select id from public.shopping_list_items where list_id=p_list);
  for row in select * from jsonb_array_elements(p_rows) loop
    select id into item from public.shopping_list_items where list_id=p_list and preferred_variant is null and generic_product_id=(row->>'product_id')::uuid and unit=row->>'unit' order by created_at,id limit 1;
    if item is null then
      insert into public.shopping_list_items(household_id,list_id,generic_product_id,name,unit)
        select l.household_id,p_list,id,name,row->>'unit' from public.generic_products where id=(row->>'product_id')::uuid and household_id=l.household_id returning id into item;
      if item is null then raise exception 'Ingrediente non valido'; end if;
    end if;
    insert into public.list_item_contributions(household_id,item_id,origin_type,origin_id,requested_quantity) values(l.household_id,item,'plan',p_plan,(row->>'quantity')::numeric)
      on conflict(item_id,origin_type,origin_id) do update set requested_quantity=public.list_item_contributions.requested_quantity+excluded.requested_quantity;
    affected:=array_append(affected,item);
  end loop;
  for item in select distinct unnest(affected) loop
    select coalesce(sum(requested_quantity),0) into projected from public.list_item_contributions where item_id=item;
    select coalesce(sum(quantity),0) into bought from public.purchases where list_item_id=item and voided_at is null;
    if projected<bought then raise exception 'Conflitto: quantità già acquistata superiore alla proposta'; end if;
  end loop;
  update public.shopping_lists set version=version+1,updated_at=now() where id=p_list;
  update public.meal_plans set linked_list_id=p_list where id=p_plan;
end $$;

-- Generic meal/recipe needs must not inherit a manually selected variant.
create or replace function public.add_recipe_to_list(p_recipe uuid,p_list uuid,p_servings integer,p_operation uuid) returns void language plpgsql security definer set search_path='' as $$
declare r public.recipes; l public.shopping_lists; ingredient record; item uuid; q numeric; begin
  select * into l from public.shopping_lists where id=p_list for update;
  select * into r from public.recipes where id=p_recipe;
  if not private.is_member(l.household_id) or r.household_id<>l.household_id then raise exception 'Accesso negato'; end if;
  if p_servings not between 1 and 100 then raise exception 'Porzioni non valide'; end if;
  if exists(select 1 from public.list_item_contributions where origin_type='recipe' and origin_id=p_operation) then return; end if;
  for ingredient in select i.*,g.name from public.recipe_ingredients i join public.generic_products g on g.id=i.generic_product_id where recipe_id=p_recipe loop
    q:=ingredient.quantity*p_servings/r.base_servings;
    if ingredient.unit in ('pz','conf') then q:=ceil(q); else q:=round(q,3); end if;
    select id into item from public.shopping_list_items where list_id=p_list and preferred_variant is null and generic_product_id=ingredient.generic_product_id and unit=ingredient.unit order by created_at,id limit 1;
    if item is null then
      insert into public.shopping_list_items(household_id,list_id,name,unit,generic_product_id) values(l.household_id,p_list,ingredient.name,ingredient.unit,ingredient.generic_product_id) returning id into item;
    end if;
    insert into public.list_item_contributions(household_id,item_id,origin_type,origin_id,requested_quantity) values(l.household_id,item,'recipe',p_operation,q)
      on conflict(item_id,origin_type,origin_id) do update set requested_quantity=public.list_item_contributions.requested_quantity+excluded.requested_quantity;
  end loop;
  update public.shopping_lists set version=version+1,updated_at=now() where id=p_list;
end $$;

-- Generic meal/recipe needs must not inherit a manually selected variant.
create or replace function private.add_recipe_choices_to_list(p_recipe uuid,p_list uuid,p_servings integer,p_operation uuid,p_choices jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r public.recipes; l public.shopping_lists; ingredient public.recipe_ingredients; item uuid; q numeric; product uuid; name text; choice record;
begin
  select * into l from public.shopping_lists where id=p_list for update;
  select * into r from public.recipes where id=p_recipe;
  if auth.uid() is null or l.id is null or r.id is null or r.household_id<>l.household_id or not private.is_member(l.household_id) then raise exception 'Accesso negato' using errcode='42501'; end if;
  if p_servings is null or p_servings not between 1 and 100 or p_operation is null or jsonb_typeof(p_choices) is distinct from 'object' then raise exception 'Quantità non valida: scelta ingredienti'; end if;
  if exists(select 1 from public.list_item_contributions c join public.shopping_list_items i on i.id=c.item_id where c.origin_type='recipe' and c.origin_id=p_operation and i.list_id=p_list and c.household_id=l.household_id) then return; end if;
  for choice in select * from jsonb_each_text(p_choices) loop
    if not exists(select 1 from public.recipe_ingredients where id=choice.key::uuid and recipe_id=p_recipe) then raise exception 'Quantità non valida: ingrediente estraneo'; end if;
  end loop;
  for ingredient in select * from public.recipe_ingredients where recipe_id=p_recipe loop
    product:=coalesce((p_choices->>ingredient.id::text)::uuid,ingredient.generic_product_id);
    if product<>ingredient.generic_product_id and not exists(select 1 from public.recipe_ingredient_alternatives where ingredient_id=ingredient.id and generic_product_id=product) then raise exception 'Quantità non valida: alternativa non prevista'; end if;
    select g.name into name from public.generic_products g where g.id=product and g.household_id=l.household_id;
    if name is null then raise exception 'Accesso negato' using errcode='42501'; end if;
    q:=ingredient.quantity*p_servings/r.base_servings;
    if ingredient.unit in ('pz','conf') then q:=ceil(q); else q:=round(q,3); end if;
    select id into item from public.shopping_list_items where list_id=p_list and preferred_variant is null and generic_product_id=product and specific_product_id is null and preferred_brand is null and preferred_package_quantity is null and unit=ingredient.unit order by created_at,id limit 1;
    if item is null then insert into public.shopping_list_items(household_id,list_id,name,unit,generic_product_id) values(l.household_id,p_list,name,ingredient.unit,product) returning id into item; end if;
    insert into public.list_item_contributions(household_id,item_id,origin_type,origin_id,requested_quantity)
      values(l.household_id,item,'recipe',p_operation,q)
      on conflict(item_id,origin_type,origin_id) do update set requested_quantity=public.list_item_contributions.requested_quantity+excluded.requested_quantity;
  end loop;
  update public.shopping_lists set version=version+1,updated_at=now() where id=p_list;
end $$;
