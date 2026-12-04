import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const root = new URL('../supabase/migrations/', import.meta.url);
const apply = async (name) => db.exec(await readFile(new URL(name, root), 'utf8'));
const id = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const addIdentity = (user, email, ref) => db.query(
  "insert into auth.users values ($1,$2,now(),jsonb_build_object('myops_user_ref',$3::text,'myops_bridge','opsfinance-v1'))",
  [user,email,ref],
);
const legacy = (ref,user,email) => db.query(
  "select opsfinance_provision_myops_identity($1,$2,$3,'Synthetic owner','Existing workspace') as result",
  [ref,user,email],
).then((reply) => reply.rows[0].result);
const bound = (ref,user,email,org) => db.query(
  "select opsfinance_provision_bound_customer($1,$2,$3,'Synthetic owner',$4,'New workspace') as result",
  [ref,user,email,org],
).then((reply) => reply.rows[0].result);
try {
  await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; grant usage on schema auth to service_role;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
create table users(id uuid primary key,email text,name text);
create table businesses(id uuid primary key default gen_random_uuid(),name text);
create table business_members(business_id uuid references businesses,id uuid default gen_random_uuid(),user_id uuid references users,role text,unique(business_id,user_id));
create table myops_identity_links(user_ref text primary key,supabase_user_id uuid references users,business_id uuid references businesses,enabled boolean,unique(user_ref,supabase_user_id));

grant select,insert,update on myops_identity_links to service_role;`);
  await apply('20261102065104_finance_myops_identity_provisioning.sql');
  const oldRef = 'a'.repeat(43), newRef = 'b'.repeat(43);
  const oldEmail = 'existing@example.invalid', newEmail = 'new@example.invalid';
  await addIdentity(id(1),oldEmail,oldRef);
  await addIdentity(id(2),newEmail,newRef);
  await db.exec('set role service_role');
  const existing = await legacy(oldRef,id(1),oldEmail);
  await db.exec('reset role');
  await db.query('insert into public.users(id,email,name) values($1,$2,$3)',[id(2),newEmail,'Auth trigger profile']);
  await apply('20261124080531_opsfinance_central_organization_mapping.sql');
  await apply('20261204000050_finance_customer_auth_profile_compatibility.sql');
  await apply('20261204000100_finance_bound_customer.sql');
  await db.exec('set role service_role');
  await assert.rejects(bound(oldRef,id(1),oldEmail,id(3)),/Existing workspace requires reconciliation/);
  const first = await bound(newRef,id(2),newEmail,id(4));
  assert.deepEqual(await bound(newRef,id(2),newEmail,id(4)),first);
  await assert.rejects(bound(newRef,id(2),newEmail,id(5)),/Existing workspace requires reconciliation/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(bound(newRef,id(2),newEmail,id(4)),/permission denied/);
  await db.exec('reset role');
  await db.exec('drop function public.opsfinance_provision_bound_customer(text,uuid,text,text,uuid,text)');
  await db.exec('set role service_role');
  assert.deepEqual(await legacy(oldRef,id(1),oldEmail),existing);
  assert.deepEqual(await legacy(newRef,id(2),newEmail),first);
  assert.equal((await db.query('select count(*)::int as count from businesses')).rows[0].count,2);
  console.log('Finance SQL upgrade, legacy preservation, retries, conflict denial and rollback PASS');
} finally {
  await db.close();
}
