-- Removal is now a hard delete of the list entry, never of its catalog product.
create function private.remove_shopping_item(p_item uuid,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare h uuid; parent_id uuid; current_version integer;
begin
 select household_id,list_id into h,parent_id from public.shopping_list_items where id=p_item;
 if auth.uid() is null or h is null or not private.is_member(h) then raise exception 'Accesso negato' using errcode='42501'; end if;
 select version into current_version from public.shopping_lists where id=parent_id and household_id=h for update;
 if p_version is distinct from current_version then raise exception 'Lista modificata: ricarica'; end if;
 perform 1 from public.shopping_list_items where id=p_item and household_id=h for update;
 if not found then raise exception 'Accesso negato' using errcode='42501'; end if;
 delete from public.purchases where list_item_id=p_item and household_id=h;
 delete from public.price_estimate_snapshots where household_id=h and jsonb_path_exists(detail_json,'$.** ? (@ == $id)',jsonb_build_object('id',p_item::text));
 delete from public.shopping_list_items where id=p_item and household_id=h;
 -- Contributions cascade; recipes, meal plans, catalog cards and prices are preserved.
 update public.shopping_lists set version=version+1,updated_at=now() where id=parent_id and household_id=h;
end $$;
revoke all on function private.remove_shopping_item(uuid,integer) from public,anon,authenticated;
grant execute on function private.remove_shopping_item(uuid,integer) to authenticated;
create or replace function public.remove_list_item(p_item uuid,p_version integer)
returns void language sql security invoker set search_path='' as $$ select private.remove_shopping_item(p_item,p_version); $$;
revoke all on function public.remove_list_item(uuid,integer) from public,anon,authenticated;
grant execute on function public.remove_list_item(uuid,integer) to authenticated;

-- Compatibility for old app versions: removing still deletes; restoring is no longer supported.
create or replace function private.set_list_item_removed(p_id uuid,p_removed boolean,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_removed is distinct from true then raise exception 'Articolo rimosso definitivamente: aggiungilo di nuovo alla lista.'; end if;
 perform private.remove_shopping_item(p_id,p_version);
end $$;

-- Explicitly requested one-time cleanup of all previously removed entries.
update public.shopping_lists set version=version+1,updated_at=now()
 where id in(select distinct list_id from public.shopping_list_items where archived_at is not null);
delete from public.purchases where list_item_id in(select id from public.shopping_list_items where archived_at is not null);
delete from public.price_estimate_snapshots s where exists(select 1 from public.shopping_list_items i where i.archived_at is not null and i.household_id=s.household_id and jsonb_path_exists(s.detail_json,'$.** ? (@ == $id)',jsonb_build_object('id',i.id::text)));
delete from public.shopping_list_items where archived_at is not null;
alter table public.shopping_list_items add constraint shopping_list_items_no_archive check(archived_at is null);
