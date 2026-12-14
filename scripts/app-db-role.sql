-- The database user the Receipts app reads with. It can look at receipts and nothing else:
-- no passwords, no keys, no changes. install.sh runs this (with \set pw ...) and it is safe to run again.
select 'create role receipts_app_ro login' where not exists (select from pg_roles where rolname = 'receipts_app_ro') \gexec
alter role receipts_app_ro password :'pw';
alter role receipts_app_ro set default_transaction_read_only = on;
grant connect on database wrangler to receipts_app_ro;
grant usage on schema public to receipts_app_ro;
grant select on receipts, items, categories, item_categories, groups, group_members to receipts_app_ro;
grant select (id, display_name, username) on users to receipts_app_ro;
grant select (id, receipt_id, name) on file_data to receipts_app_ro;
grant select (id, type, status, started_at, ended_at, ran_by_user_id, receipt_id, group_id) on system_tasks to receipts_app_ro;
