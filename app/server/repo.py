"""Read-only access to Receipt Wrangler's database. Every query here is a SELECT."""
import psycopg
from psycopg.conninfo import make_conninfo
from psycopg_pool import ConnectionPool


class DbRepo:
    def __init__(self, host, name, user, password):
        conninfo = make_conninfo(host=host, dbname=name, user=user, password=password, connect_timeout=5)
        self.pool = ConnectionPool(conninfo, min_size=1, max_size=4, kwargs={"autocommit": True}, open=True)

    def _all(self, sql, params=()):
        with self.pool.connection() as conn:
            return conn.execute(sql, params).fetchall()

    def users(self):
        rows = self._all("select id, display_name, username from users order by id")
        return {r[0]: {"id": r[0], "name": r[1] or r[2] or f"User {r[0]}", "username": r[2]} for r in rows}

    def memberships(self, user_id):
        """Real (not the built-in 'All') groups the user belongs to, with their member counts."""
        return self._all(
            """select gm.group_id,
                      (select count(*) from group_members m where m.group_id = gm.group_id)
               from group_members gm join groups g on g.id = gm.group_id
               where gm.user_id = %s and not coalesce(g.is_all_group, false)
               order by 2 desc, 1""",
            (user_id,),
        )

    def members(self, group_id):
        return [r[0] for r in self._all("select user_id from group_members where group_id = %s order by user_id", (group_id,))]

    def receipts(self, group_ids):
        return self._all(
            """select r.id, r.name, r.amount, (r.date at time zone 'UTC')::date, r.paid_by_user_id, r.created_at,
                      (select count(*) from items i where i.receipt_id = r.id), r.group_id
               from receipts r
               where r.group_id = any(%s)
               order by r.date desc, r.id desc""",
            (list(group_ids),),
        )

    def lines(self, group_ids):
        return self._all(
            """select i.id, r.id, (r.date at time zone 'UTC')::date, r.name, r.paid_by_user_id, i.name, i.amount,
                      (select min(c.name) from item_categories ic join categories c on c.id = ic.category_id
                       where ic.item_id = i.id)
               from items i join receipts r on r.id = i.receipt_id
               where r.group_id = any(%s)
               order by r.date, r.id, i.id""",
            (list(group_ids),),
        )

    def categories(self):
        return [(r[0], r[1]) for r in self._all("select id, name from categories order by id")]

    def files(self, receipt_id):
        return [r[0] for r in self._all("select id from file_data where receipt_id = %s order by id", (receipt_id,))]

    def file_group(self, file_id):
        rows = self._all(
            "select r.group_id from file_data f join receipts r on r.id = f.receipt_id where f.id = %s", (file_id,)
        )
        return rows[0][0] if rows else None

    def existing_files(self, file_ids):
        """Which of these photos Receipt Wrangler still has."""
        return {r[0] for r in self._all("select id from file_data where id = any(%s)", (list(file_ids),))}

    def receipt_for_filename(self, filename):
        rows = self._all("select receipt_id from file_data where name = %s order by id desc limit 1", (filename,))
        return rows[0][0] if rows else None

    def failed_scan_task(self, user_id, since_epoch, exclude_ids):
        rows = self._all(
            """select id from system_tasks
               where type = 'QUICK_SCAN' and status = 'FAILED' and ran_by_user_id = %s
                 and started_at >= to_timestamp(%s) - interval '5 seconds'
                 and not (id = any(%s))
               order by id limit 1""",
            (user_id, since_epoch, list(exclude_ids)),
        )
        return rows[0][0] if rows else None
