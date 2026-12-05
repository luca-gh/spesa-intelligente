import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

it('aggiorna il database eliminando solo gli articoli rimossi e i relativi acquisti', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create schema auth;create role authenticated nologin;create role anon nologin;
      create table auth.users(id uuid primary key);grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create publication supabase_realtime;
      insert into auth.users values('00000000-0000-4000-8000-000000000001');
      select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',false);`)
    const files = readdirSync('supabase/migrations')
      .filter((file) => file.endsWith('.sql'))
      .sort()
    const migration = files.find((file) => file.endsWith('_permanent_shopping_item_removal.sql'))!
    for (const file of files.filter((file) => file < migration))
      await db.exec(readFileSync('supabase/migrations/' + file, 'utf8'))
    await db.exec(`do $$ declare h uuid;l uuid;i uuid;p uuid;s uuid;v integer;begin
      h:=public.create_household('Fixture pulizia');l:=public.ensure_shopping_list(h);
      p:=(public.save_catalog_product('Catalogo da conservare')->>'id')::uuid;
      insert into public.stores(household_id,name)values(h,'Negozio')returning id into s;
      perform public.set_product_prices(p,s,4,3,'package');
      perform public.add_list_item(l,'Attivo',1,'pz');
      i:=public.add_list_item(l,'Rimosso',1,'pz');
      perform public.record_purchase(gen_random_uuid(),i,1,1,s,p);
      select version into v from public.shopping_lists where id=l;
      perform public.set_list_item_removed(i,true,v);
    end $$;`)
    const before = (await db.query<{ version: number }>('select version from shopping_lists')).rows[0].version
    expect(
      (await db.query('select id from shopping_list_items where archived_at is not null')).rows,
    ).toHaveLength(1)
    await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'))
    expect((await db.query('select name from shopping_list_items')).rows).toEqual([{ name: 'Attivo' }])
    expect((await db.query('select id from purchases')).rows).toHaveLength(0)
    expect((await db.query('select id from list_item_contributions')).rows).toHaveLength(1)
    expect((await db.query('select id from specific_products')).rows).toHaveLength(1)
    expect(
      (await db.query('select price_amount,discounted_price_amount from product_prices')).rows,
    ).toMatchObject([{ price_amount: '4.00', discounted_price_amount: '3.00' }])
    expect((await db.query<{ version: number }>('select version from shopping_lists')).rows[0].version).toBe(
      before + 1,
    )
  } finally {
    await db.close()
  }
}, 60000)
