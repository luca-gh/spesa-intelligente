begin;
set local statement_timeout='30s';
create temporary table variant_context(id uuid) on commit drop;
insert into variant_context values(gen_random_uuid());
insert into auth.users(id,aud,role,email,created_at,updated_at) select id,'authenticated','authenticated','variant-'||id||'@example.invalid',now(),now() from variant_context;
select set_config('request.jwt.claim.sub',(select id::text from variant_context),true);
set local role authenticated;
do $$
declare h uuid; l uuid; p uuid; g uuid; a uuid; b uuid; plain uuid; r uuid; plan uuid; v integer; pv integer; n integer;
begin
 h:=public.create_household('Fixture varianti');l:=public.ensure_shopping_list(h);
 p:=(public.save_catalog_product('Yogurt fixture',p_brand:='A',p_variant:='Vaniglia',p_quantity:=500,p_unit:='g')->>'id')::uuid;
 select generic_product_id into g from public.specific_products where id=p;
 perform public.save_catalog_product('Yogurt fixture',p_brand:='A',p_variant:='Cacao',p_quantity:=250,p_unit:='g');
 perform public.save_catalog_product('Yogurt fixture',p_brand:='B',p_variant:='Vaniglia',p_quantity:=500,p_unit:='g');
 a:=public.add_shopping_product_variant(l,'Yogurt fixture',500,'g',g,null,null,null,null,'Vaniglia');
 b:=public.add_shopping_product_variant(l,'Yogurt fixture',250,'g',g,null,'A',250,'g','Cacao');
 if a=b or not exists(select 1 from public.shopping_list_items where id=a and preferred_variant='Vaniglia' and preferred_brand is null) or not exists(select 1 from public.shopping_list_items where id=b and preferred_variant='Cacao' and preferred_brand='A') then raise exception 'Variants not persisted independently'; end if;
 select count(*) into n from public.shopping_list_items where list_id=l;
 select version into v from public.shopping_lists where id=l;
 begin
  perform public.add_shopping_product_variant(l,'Yogurt fixture',1,'g',g,null,'B',null,null,'Cacao');
  raise exception 'Unavailable combination accepted';
 exception when raise_exception then if sqlerrm not like 'Quantità non valida:%' then raise; end if; end;
 if (select count(*) from public.shopping_list_items where list_id=l)<>n or (select version from public.shopping_lists where id=l)<>v then raise exception 'Partial failed insert'; end if;
 begin
  perform public.add_shopping_product_variant(l,'Libero',1,'pz',null,null,null,null,null,'Vaniglia');
  raise exception 'Free item preference accepted';
 exception when raise_exception then if sqlerrm not like 'Quantità non valida:%' then raise; end if; end;
 r:=public.save_recipe('Ricetta fixture',1,'',null,jsonb_build_array(jsonb_build_object('product_id',g,'quantity',100,'unit','g')));
 perform public.add_recipe_to_list(r,l,1,gen_random_uuid());
 perform public.add_recipe_choices_to_list(r,l,1,gen_random_uuid(),'{}');
 if exists(select 1 from public.list_item_contributions where item_id in(a,b) and origin_type='recipe') then raise exception 'Recipe inherited variant'; end if;
 if not exists(select 1 from public.shopping_list_items where list_id=l and generic_product_id=g and preferred_variant is null) then raise exception 'Missing plain recipe item'; end if;
 insert into public.meal_plans(household_id,week_start)values(h,'2026-11-23')returning id into plan;
 select version into v from public.shopping_lists where id=l;select version into pv from public.meal_plans where id=plan;
 perform public.apply_plan_diff(l,plan,v,jsonb_build_array(jsonb_build_object('product_id',g,'quantity',200,'unit','g')),pv);
 if exists(select 1 from public.list_item_contributions where item_id in(a,b) and origin_type='plan') then raise exception 'Plan inherited variant'; end if;
 plain:=public.add_shopping_product(l,'Yogurt fixture',1,'conf',g);
 if exists(select 1 from public.shopping_list_items where id=plain and preferred_variant is not null) then raise exception 'Legacy request changed'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.add_shopping_product_variant(l,'Yogurt fixture',1,'g',g,null,null,null,null,'Vaniglia');
  raise exception 'Foreign family insert allowed';
 exception when insufficient_privilege then null; end;
 if exists(select 1 from public.shopping_list_items where id in(a,b)) then raise exception 'Foreign read allowed'; end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.add_shopping_product_variant(uuid,text,numeric,text,uuid,uuid,text,numeric,text,text)','execute') or exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='add_shopping_product_variant' and prosecdef) then raise exception 'Unsafe variant RPC'; end if;
end $$;
rollback;
select 'PASS' as status,'Variant preferences, independent rows, recipe/plan isolation and household RLS verified' as verification;
