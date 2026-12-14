import { test, expect } from '@playwright/test';
import { parseConnectionInput } from '../../supabase/functions/data-sources/connectionInput';
import {
  describeConnectionError,
  describeMysqlError,
  describeMysqlQueryError,
  describeSqlServerError,
} from '../../supabase/functions/data-sources/connectionErrors';
import { buildSqlServerStructure, checkValues, sqlServerType } from '../../supabase/functions/data-sources/sqlserverStructure';
import { buildMysqlStructure, enumValues } from '../../supabase/functions/data-sources/mysqlStructure';
import { readStructure } from '../../supabase/functions/data-sources/introspect';
import { checkSql } from '../../supabase/functions/query/checkSql';
import { applyEdits, MAX_SQL_LENGTH, toStoredQueries } from '../../supabase/functions/query/historyEntry';
import { buildColumnsPrompt, buildPrompt, cleanColumns, cleanPlan, describeStructure, MAX_ROWS } from '../../supabase/functions/query/describeStructure';
import { combineAnswers } from '../../supabase/functions/query/combineAnswers';

// Pure logic behind Query (SPA-487..492) — no database, no AI, no browser.

const config = { type: 'postgres' as const, host: 'db.example.com', port: 5432, database: 'shop', username: 'reader', password: 'x', ssl: true };

// A small shop, shaped like what introspect.ts stores.
const shop = {
  tables: [
    {
      schema: 'public',
      name: 'customers',
      kind: 'table',
      comment: 'People who buy from the shop',
      columns: [
        { name: 'id', type: 'integer', nullable: false, comment: null },
        { name: 'country', type: 'text', nullable: true, comment: null },
      ],
      primaryKey: ['id'],
      foreignKeys: [],
    },
    {
      schema: 'public',
      name: 'orders',
      kind: 'table',
      comment: null,
      columns: [
        { name: 'id', type: 'integer', nullable: false, comment: null },
        { name: 'customer_id', type: 'integer', nullable: false, comment: null },
        { name: 'status', type: 'order_status', nullable: false, comment: 'Where the order is' },
      ],
      primaryKey: ['id'],
      foreignKeys: [{ columns: ['customer_id'], references: { schema: 'public', table: 'customers', columns: ['id'] } }],
    },
  ],
  enums: [{ schema: 'public', name: 'order_status', values: ['paid', 'cancelled'] }],
};

test.describe('parseConnectionInput', () => {
  test('trims the fields and fills in the defaults', () => {
    const parsed = parseConnectionInput({ host: '  db.example.com ', database: ' shop', username: 'reader ', password: ' p w ' });
    expect(parsed).toEqual({
      config: { type: 'postgres', host: 'db.example.com', port: 5432, database: 'shop', username: 'reader', password: ' p w ', ssl: true, ca: null },
    });
  });

  test('keeps the port and SSL it is given', () => {
    const parsed = parseConnectionInput({ ...config, port: '6543', ssl: false });
    expect(parsed).toEqual({ config: { ...config, port: 6543, ssl: false, ca: null } });
  });

  const pem = '-----BEGIN CERTIFICATE-----\nMIIEQTCCAqmgAwIBAgIU\n-----END CERTIFICATE-----';

  test('keeps a CA certificate (trimmed) with SSL on', () => {
    expect(parseConnectionInput({ ...config, ssl_ca: `\n  ${pem}  \n` })).toEqual({ config: { ...config, ca: pem } });
  });

  test('ignores the CA certificate with SSL off, and when empty', () => {
    expect(parseConnectionInput({ ...config, ssl: false, ssl_ca: pem })).toEqual({ config: { ...config, ssl: false, ca: null } });
    expect(parseConnectionInput({ ...config, ssl_ca: '   ' })).toEqual({ config: { ...config, ca: null } });
  });

  test('refuses a CA certificate that is not PEM, or too long', () => {
    const notPem = parseConnectionInput({ ...config, ssl_ca: 'not a certificate' });
    expect('error' in notPem && notPem.error).toContain('PEM format');
    const tooLong = parseConnectionInput({ ...config, ssl_ca: `${pem}\n${'x'.repeat(20001)}` });
    expect('error' in tooLong && tooLong.error).toContain('too long');
  });

  test('says what is missing or wrong', () => {
    expect(parseConnectionInput({ ...config, host: ' ' })).toEqual({ error: 'Host is required' });
    expect(parseConnectionInput({ ...config, port: 70000 })).toEqual({ error: 'Port must be a number between 1 and 65535' });
    expect(parseConnectionInput({ ...config, port: 'abc' })).toEqual({ error: 'Port must be a number between 1 and 65535' });
    expect(parseConnectionInput({ ...config, database: '' })).toEqual({ error: 'Database is required' });
    expect(parseConnectionInput({ ...config, username: '' })).toEqual({ error: 'Username is required' });
    expect(parseConnectionInput({ ...config, password: '' })).toEqual({ error: 'Password is required' });
  });
});

test.describe('describeConnectionError', () => {
  test('turns driver errors into something to act on', () => {
    expect(describeConnectionError({ code: '28P01' }, config)).toBe('Wrong username or password.');
    expect(describeConnectionError({ code: '3D000' }, config)).toBe(`The database "shop" doesn't exist on this server.`);
    expect(describeConnectionError({ code: 'ENOTFOUND' }, config)).toContain(`Couldn't find the host "db.example.com"`);
    expect(describeConnectionError({ code: 'ECONNREFUSED' }, config)).toContain('db.example.com:5432 refused the connection');
    expect(describeConnectionError({ code: 'CONNECT_TIMEOUT' }, config)).toContain("didn't answer within 5 seconds");
    expect(describeConnectionError({ message: 'self-signed certificate' }, config)).toContain('add its CA certificate');
  });

  test('an SSL setup that fails (unknown CA, or the runtime\'s "write UNKNOWN"): add the CA certificate', () => {
    for (const message of ['write UNKNOWN', 'unable to verify the first certificate', 'invalid peer certificate: UnknownIssuer']) {
      expect(describeConnectionError({ message }, config), message).toContain('add its CA certificate (e.g. ca.pem)');
      expect(describeMysqlError({ message }, { ...config, type: 'mysql' }), message).toContain('add its CA certificate (e.g. ca.pem)');
    }
  });

  test('with a CA certificate given: says to check it is the right one', () => {
    const withCa = { ...config, ca: '-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----' };
    expect(describeConnectionError({ message: 'unable to verify the first certificate' }, withCa)).toContain(
      "couldn't be verified with the CA certificate given",
    );
    expect(describeMysqlError({ message: 'write UNKNOWN' }, { ...withCa, type: 'mysql' })).toContain(
      'Check the CA certificate is this server',
    );
  });

  test('with SSL off, a dropped connection is not about certificates', () => {
    expect(describeMysqlError({ message: 'write UNKNOWN' }, { ...config, type: 'mysql', ssl: false })).toBe(
      "Couldn't connect: write UNKNOWN",
    );
  });

  test('anything else keeps its message, after the prefix', () => {
    expect(describeConnectionError({ message: 'boom' }, config)).toBe("Couldn't connect: boom");
    expect(describeConnectionError({ message: 'boom' }, config, '')).toBe('boom');
  });
});

test.describe('readStructure', () => {
  // Stands in for the driver: answers the three catalog queries in order.
  function fakeSql(columns: object[], keys: object[], enums: object[]) {
    const answers = [columns, keys, enums];
    return { unsafe: async () => answers.shift() };
  }

  test('groups columns into tables and attaches their keys', async () => {
    const sql = fakeSql(
      [
        { schema: 'public', table: 'orders', kind: 'r', table_comment: null, column: 'id', type: 'integer', nullable: false, column_comment: null },
        { schema: 'public', table: 'orders', kind: 'r', table_comment: null, column: 'customer_id', type: 'integer', nullable: false, column_comment: null },
        { schema: 'sales', table: 'monthly', kind: 'v', table_comment: 'Per month', column: 'total', type: 'numeric(10,2)', nullable: true, column_comment: null },
      ],
      [
        { type: 'p', schema: 'public', table: 'orders', columns: ['id'], ref_schema: null, ref_table: null, ref_columns: [] },
        { type: 'f', schema: 'public', table: 'orders', columns: ['customer_id'], ref_schema: 'public', ref_table: 'customers', ref_columns: ['id'] },
        // A key on a table the user can't read is dropped.
        { type: 'p', schema: 'secret', table: 'salaries', columns: ['id'], ref_schema: null, ref_table: null, ref_columns: [] },
      ],
      [
        { schema: 'public', name: 'order_status', values: ['paid', 'cancelled'] },
        // Enums in schemas with no readable tables are left out.
        { schema: 'auth', name: 'aal_level', values: ['aal1'] },
      ],
    );

    const structure = await readStructure(sql, 'ds-1', 'shop');

    expect(structure.dataSourceId).toBe('ds-1');
    expect(structure.database).toBe('shop');
    expect(structure.tables.map((t) => `${t.schema}.${t.name}:${t.kind}`)).toEqual(['public.orders:table', 'sales.monthly:view']);
    const orders = structure.tables[0]!;
    expect(orders.columns.map((c) => c.name)).toEqual(['id', 'customer_id']);
    expect(orders.primaryKey).toEqual(['id']);
    expect(orders.foreignKeys).toEqual([
      { columns: ['customer_id'], references: { schema: 'public', table: 'customers', columns: ['id'] } },
    ]);
    expect(structure.tables[1]!.comment).toBe('Per month');
    expect(structure.enums).toEqual([{ schema: 'public', name: 'order_status', values: ['paid', 'cancelled'] }]);
  });
});

test.describe('checkSql', () => {
  test('lets a single SELECT through, without trailing semicolons', () => {
    expect(checkSql('  select 1;  ')).toEqual({ sql: 'select 1' });
    expect(checkSql('SELECT name FROM public.products;;')).toEqual({ sql: 'SELECT name FROM public.products' });
    expect(checkSql('with t as (select 1) select * from t')).toEqual({ sql: 'with t as (select 1) select * from t' });
  });

  test('refuses anything else', () => {
    expect(checkSql('')).toEqual({ error: "There's no SQL to run." });
    expect(checkSql('select 1; drop table orders')).toEqual({
      error: "The SQL has more than one statement, so it wasn't run.",
    });
    expect(checkSql('delete from public.orders')).toEqual({
      error: "The SQL isn't a SELECT query, so it wasn't run.",
    });
    expect(checkSql('selection from x')).toEqual({ error: "The SQL isn't a SELECT query, so it wasn't run." });
  });
});

test.describe('checkSql, SQL edited by hand', () => {
  test("doesn't reach beyond the tables: files, other servers, other sessions", () => {
    for (const sql of [
      "select * from t into outfile '/tmp/x'",
      "select load_file('/etc/passwd')",
      "select pg_read_file('x')",
      "select * from dblink_connect('host=x')",
      'select pg_terminate_backend(1)',
      'select /*!50000 1 */ 1',
    ]) {
      expect(checkSql(sql), sql).toHaveProperty('error');
    }
    expect(checkSql('select profile, outfiles from t /* note */')).toHaveProperty('sql');
  });

  test('a long run of semicolons is dropped quickly', () => {
    expect(checkSql(`select 1${'; '.repeat(10_000)}`)).toEqual({ sql: 'select 1' });
  });
});

test.describe('past queries', () => {
  const answers = [
    { dataSourceId: 'a', dataSourceName: 'Shop', explanation: 'x', sql: 'select 1', rows: [['secret'], ['data']] },
    { dataSourceId: 'b', dataSourceName: 'CRM', explanation: 'No such table', sql: '', error: 'No such table', unanswerable: true },
    { dataSourceId: 'c', dataSourceName: 'Logs', sql: 'select 2', error: 'invalid input: "secret"' },
  ];

  test('keeps the SQL and how many rows, never the rows or the errors', () => {
    const stored = toStoredQueries(answers, ['a']);
    expect(stored.map((q) => [q.status, q.rowCount, q.edited])).toEqual([
      ['ok', 2, true],
      ['unanswerable', null, false],
      ['failed', null, false],
    ]);
    expect(JSON.stringify(stored)).not.toContain('secret');
  });

  test('edited SQL replaces the stored one, and only then counts as a change', () => {
    const stored = toStoredQueries(answers);
    expect(applyEdits(stored, undefined)).toEqual({ queries: stored, changedIds: [] });
    expect(applyEdits(stored, { a: ' select 1; ' })).toEqual({ queries: stored, changedIds: [] });

    const edited = applyEdits(stored, { a: 'select 9;' });
    if ('error' in edited) throw new Error(edited.error);
    expect(edited.changedIds).toEqual(['a']);
    expect(edited.queries[0]).toMatchObject({ sql: 'select 9', explanation: '', edited: true });
    expect(edited.queries.slice(1)).toEqual(stored.slice(1));
    // SQL written for one the AI couldn't answer.
    expect(applyEdits(stored, { b: 'select 3' })).toMatchObject({ changedIds: ['b'] });
  });

  test("refuses SQL that's empty, too long or for another connection", () => {
    const stored = toStoredQueries(answers);
    expect(applyEdits(stored, { z: 'select 1' })).toHaveProperty('error');
    expect(applyEdits(stored, { a: '  ' })).toHaveProperty('error');
    expect(applyEdits(stored, { a: 'x'.repeat(MAX_SQL_LENGTH + 1) })).toHaveProperty('error');
    expect(applyEdits(stored, ['select 1'])).toHaveProperty('error');
  });
});

test.describe('describeStructure / buildPrompt', () => {
  test('one line per column, with keys, required columns and enum values', () => {
    const text = describeStructure(shop);
    expect(text).toContain('public.customers (table) — People who buy from the shop');
    expect(text).toContain('  - id integer PK not null');
    expect(text).toContain('  - country text');
    expect(text).toContain('  - customer_id integer not null → public.customers.id');
    expect(text).toContain('  - status order_status not null — Where the order is');
    expect(text).toContain("  - public.order_status: 'paid', 'cancelled'");
  });

  test('the prompt carries the structure, the rules and the question', () => {
    const prompt = buildPrompt(shop, '¿Cuántos pedidos se cancelaron?', '2026-10-16');
    expect(prompt).toContain(describeStructure(shop));
    expect(prompt).toContain('a single SELECT');
    expect(prompt).toContain(`At most ${MAX_ROWS} rows`);
    expect(prompt).toContain('Today is 2026-10-16');
    expect(prompt).toContain('Question: ¿Cuántos pedidos se cancelaron?');
    // Always English, also for a question in another language; repeated
    // last, right after the question: some models (Qwen) otherwise drift
    // into another language for the explanation.
    expect(prompt).toContain('always written in English, whatever language the question is in');
    expect(prompt.trimEnd().endsWith('Write the explanation in English.')).toBe(true);
    expect(prompt).toContain('Never switch to another language');
    // Joins: a wrong or missing ON gives every group the same total.
    expect(prompt).toContain('Join tables only through the foreign keys shown above');
    expect(prompt).toContain('aggregate each one in its own subquery or CTE first');
  });
});

// ── SQL Server ───────────────────────────────────────────────────────────────

const azure = { ...config, type: 'sqlserver' as const, host: 'shop.database.windows.net', port: 1433 };

test.describe('SQL Server — connection input and errors', () => {
  test('the engine sets the default port, and unknown engines are refused', () => {
    const parsed = parseConnectionInput({ type: 'sqlserver', host: 'shop.database.windows.net', database: 'shop', username: 'reader', password: 'p' });
    expect(parsed).toEqual({ config: { ...azure, password: 'p', ca: null } });
    expect(parseConnectionInput({ ...azure, type: 'oracle' })).toEqual({ error: 'Database type must be PostgreSQL, SQL Server, MySQL or Firestore' });
  });

  test("Azure's firewall, logins and missing databases are told apart", () => {
    const blocked = {
      message: "Cannot open server 'shop' requested by the login. Client with IP address '20.1.2.3' is not allowed to access the server.",
      number: 40615,
    };
    expect(describeSqlServerError(blocked, azure)).toBe(
      "The server's firewall refused the connection from 20.1.2.3. Allow that address (or the portal's range) in the server's Networking settings.",
    );
    expect(describeSqlServerError({ code: 'ELOGIN', message: "Login failed for user 'reader'." }, azure)).toBe('Wrong username or password.');
    expect(describeSqlServerError({ number: 4060, message: 'Cannot open database "shop"' }, azure)).toContain(`The database "shop" doesn't exist`);
    expect(describeSqlServerError({ code: 'ETIMEOUT', message: 'Failed to connect in 30000ms' }, azure)).toContain("didn't answer within 30 seconds. If it's an Azure SQL serverless database");
    expect(describeSqlServerError({ message: 'boom' }, azure, '')).toBe('boom');
    expect(describeSqlServerError({ message: 'Failed to connect to x:1433 - read ECONNRESET' }, azure)).toContain(
      'closed the connection while setting up encryption',
    );
  });
});

test.describe('SQL Server — structure', () => {
  test('types keep their length and precision', () => {
    expect(sqlServerType({ data_type: 'nvarchar', max_length: 100 })).toBe('nvarchar(100)');
    expect(sqlServerType({ data_type: 'varchar', max_length: -1 })).toBe('varchar(max)');
    expect(sqlServerType({ data_type: 'decimal', precision: 10, scale: 2 })).toBe('decimal(10,2)');
    expect(sqlServerType({ data_type: 'datetime2' })).toBe('datetime2');
  });

  test('a CHECK that lists fixed values becomes the column’s allowed values', () => {
    expect(checkValues("([status]='pending' OR [status]='paid' OR [status]='it''s')")).toEqual({
      column: 'status',
      values: ['pending', 'paid', "it's"],
    });
    // Anything else isn't a list of values.
    expect(checkValues('([unit_price]>(0))')).toBeNull();
    expect(checkValues("([a]='x' OR [b]='y')")).toBeNull();
    expect(checkValues("([status]='x' AND [qty]>(1))")).toBeNull();
  });

  test('catalog rows become the same structure Postgres produces', () => {
    const structure = buildSqlServerStructure(
      {
        columns: [
          { schema: 'dbo', table: 'orders', kind: 'BASE TABLE', column: 'id', data_type: 'int', is_nullable: 'NO', table_comment: 'One purchase' },
          { schema: 'dbo', table: 'orders', kind: 'BASE TABLE', column: 'customer_id', data_type: 'int', is_nullable: 'NO' },
          { schema: 'dbo', table: 'orders', kind: 'BASE TABLE', column: 'status', data_type: 'varchar', max_length: 20, is_nullable: 'NO' },
          { schema: 'dbo', table: 'monthly', kind: 'VIEW', column: 'total', data_type: 'decimal', precision: 10, scale: 2, is_nullable: 'YES' },
        ],
        primaryKeys: [{ schema: 'dbo', table: 'orders', column: 'id' }],
        foreignKeys: [
          { fk_name: 'FK_orders_customers', schema: 'dbo', table: 'orders', column: 'customer_id', ref_schema: 'dbo', ref_table: 'customers', ref_column: 'id' },
        ],
        checks: [{ schema: 'dbo', table: 'orders', definition: "([status]='paid' OR [status]='cancelled')" }],
      },
      'ds-2',
      'shop',
    );

    expect(structure.tables.map((t: any) => `${t.schema}.${t.name}:${t.kind}`)).toEqual(['dbo.orders:table', 'dbo.monthly:view']);
    const orders = structure.tables[0];
    expect(orders.comment).toBe('One purchase');
    expect(orders.primaryKey).toEqual(['id']);
    expect(orders.foreignKeys).toEqual([{ columns: ['customer_id'], references: { schema: 'dbo', table: 'customers', columns: ['id'] } }]);
    expect(orders.columns[2]).toEqual({ name: 'status', type: 'varchar(20)', nullable: false, comment: null, values: ['paid', 'cancelled'] });
    expect(structure.tables[1].columns[0]).toMatchObject({ type: 'decimal(10,2)', nullable: true });
    expect(structure.enums).toEqual([]);
  });
});

test.describe('SQL Server — prompt', () => {
  test('asks for T-SQL with TOP instead of LIMIT, and lists the allowed values', () => {
    const tsql = {
      tables: [
        {
          schema: 'dbo',
          name: 'orders',
          kind: 'table',
          comment: null,
          columns: [{ name: 'status', type: 'varchar(20)', nullable: false, comment: null, values: ['paid', 'cancelled'] }],
          primaryKey: [],
          foreignKeys: [],
        },
      ],
      enums: [],
    };
    const prompt = buildPrompt(tsql, 'How many orders were cancelled?', '2026-10-16', 'sqlserver');
    expect(prompt).toContain('You write Microsoft SQL Server (T-SQL) queries');
    expect(prompt).toContain('use SELECT TOP (n), never LIMIT');
    expect(prompt).toContain('(e.g. dbo.orders)');
    expect(prompt).toContain("  - status varchar(20) not null (one of 'paid', 'cancelled')");
    expect(prompt).not.toContain('ILIKE');
  });

  test('Postgres keeps its own dialect', () => {
    const prompt = buildPrompt(shop, 'q', '2026-10-16');
    expect(prompt).toContain('You write PostgreSQL queries');
    expect(prompt).toContain('add a LIMIT');
  });
});

// ── MySQL ────────────────────────────────────────────────────────────────────

const aiven = { ...config, type: 'mysql' as const, host: 'shop.aivencloud.com', port: 3306 };

test.describe('MySQL — connection input and errors', () => {
  test('MySQL defaults to port 3306', () => {
    const parsed = parseConnectionInput({ type: 'mysql', host: 'shop.aivencloud.com', database: 'shop', username: 'reader', password: 'p' });
    expect(parsed).toEqual({ config: { ...aiven, password: 'p', ca: null } });
  });

  test('logins, databases, SSL and the network are told apart', () => {
    expect(describeMysqlError({ code: 'ER_ACCESS_DENIED_ERROR', errno: 1045, sqlMessage: "Access denied for user 'reader'@'1.2.3.4'" }, aiven)).toBe(
      'Wrong username or password.',
    );
    // TiDB Cloud says it without the MySQL code.
    expect(describeMysqlError({ code: 'ER_UNKNOWN_ERROR', message: 'Access denied. Please check your user name and password.' }, aiven)).toBe(
      'Wrong username or password.',
    );
    expect(describeMysqlError({ errno: 1044, sqlMessage: "Access denied for user 'reader'@'%' to database 'shop'" }, aiven)).toBe(
      'This user isn\'t allowed to open the database "shop".',
    );
    expect(describeMysqlError({ errno: 1049, sqlMessage: "Unknown database 'shop'" }, aiven)).toBe('The database "shop" doesn\'t exist on this server.');
    expect(describeMysqlError({ errno: 1130, message: "Host '1.2.3.4' is not allowed to connect to this MySQL server" }, aiven)).toContain(
      "refused connections from the portal's address",
    );
    expect(describeMysqlError({ message: 'Connections using insecure transport are prohibited' }, { ...aiven, ssl: false })).toBe(
      'The server only accepts encrypted connections. Turn SSL on.',
    );
    expect(describeMysqlError({ code: 'HANDSHAKE_NO_SSL_SUPPORT', message: 'Server does not support secure connection' }, aiven)).toBe(
      "The server doesn't support encrypted connections. Turn SSL off.",
    );
    expect(describeMysqlError({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }, aiven)).toContain("didn't answer within 10 seconds");
    expect(describeMysqlError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND shop.aivencloud.com' }, aiven)).toBe(
      'Couldn\'t find the host "shop.aivencloud.com". Check the address.',
    );
  });

  test('query failures say what to do', () => {
    expect(describeMysqlQueryError({ errno: 3024 }, aiven)).toContain('took longer than 15 seconds');
    expect(describeMysqlQueryError({ code: 'PROTOCOL_SEQUENCE_TIMEOUT' }, aiven)).toContain('took longer than 15 seconds');
    expect(describeMysqlQueryError({ errno: 1792 }, aiven)).toContain('Query only reads');
    expect(describeMysqlQueryError({ errno: 1142, sqlMessage: 'SELECT command denied' }, aiven)).toContain("isn't allowed to read");
    expect(describeMysqlQueryError({ errno: 1146, sqlMessage: "Table 'shop.refunds' doesn't exist" }, aiven)).toContain('Try Refresh structure');
    expect(
      describeMysqlQueryError({ errno: 1235, sqlMessage: "This version of MySQL doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'" }, aiven),
    ).toContain("can't run the query as written");
    expect(describeMysqlQueryError({ errno: 1055, sqlMessage: 'Expression #1 of ORDER BY clause is not in GROUP BY clause' }, aiven)).toContain(
      "can't run the query as written",
    );
    expect(describeMysqlQueryError({ errno: 1064, sqlMessage: 'You have an error in your SQL syntax' }, aiven)).toBe(
      'The query failed: You have an error in your SQL syntax',
    );
  });
});

test.describe('MySQL — structure', () => {
  test('ENUM columns keep their values, other types stay as they are', () => {
    expect(enumValues("enum('pending','paid','it''s')")).toEqual(['pending', 'paid', "it's"]);
    expect(enumValues('varchar(100)')).toBeNull();
    expect(enumValues("set('a','b')")).toBeNull();
  });

  test('catalog rows become the same structure Postgres produces', () => {
    const structure = buildMysqlStructure(
      {
        columns: [
          { schema: 'shop', table: 'orders', kind: 'BASE TABLE', table_comment: 'One purchase', column: 'id', column_type: 'int', is_nullable: 'NO', column_comment: '' },
          { schema: 'shop', table: 'orders', kind: 'BASE TABLE', table_comment: 'One purchase', column: 'customer_id', column_type: 'int unsigned', is_nullable: 'NO', column_comment: '' },
          { schema: 'shop', table: 'orders', kind: 'BASE TABLE', table_comment: 'One purchase', column: 'status', column_type: "enum('paid','cancelled')", is_nullable: 'NO', column_comment: 'Where the order is' },
          { schema: 'shop', table: 'monthly', kind: 'VIEW', table_comment: 'VIEW', column: 'total', column_type: 'decimal(10,2)', is_nullable: 'YES', column_comment: '' },
        ],
        primaryKeys: [{ schema: 'shop', table: 'orders', column: 'id' }],
        foreignKeys: [
          { fk_name: 'orders_ibfk_1', schema: 'shop', table: 'orders', column: 'customer_id', ref_schema: 'shop', ref_table: 'customers', ref_column: 'id' },
        ],
      },
      'ds-3',
      'shop',
    );

    expect(structure.tables.map((t: any) => `${t.schema}.${t.name}:${t.kind}`)).toEqual(['shop.orders:table', 'shop.monthly:view']);
    const orders = structure.tables[0];
    expect(orders.comment).toBe('One purchase');
    expect(orders.primaryKey).toEqual(['id']);
    expect(orders.foreignKeys).toEqual([{ columns: ['customer_id'], references: { schema: 'shop', table: 'customers', columns: ['id'] } }]);
    expect(orders.columns[0]).toEqual({ name: 'id', type: 'int', nullable: false, comment: null });
    expect(orders.columns[2]).toEqual({ name: 'status', type: 'enum', nullable: false, comment: 'Where the order is', values: ['paid', 'cancelled'] });
    // A view's comment is "VIEW" in MySQL; that's not a description.
    expect(structure.tables[1].comment).toBeNull();
    expect(structure.tables[1].columns[0]).toMatchObject({ type: 'decimal(10,2)', nullable: true });
  });

  test('the prompt asks for MySQL', () => {
    const prompt = buildPrompt(shop, 'q', '2026-11-03', 'mysql');
    expect(prompt).toContain('You write MySQL queries');
    expect(prompt).toContain('In MySQL the schema is the database');
    expect(prompt).toContain('MySQL refuses LIMIT inside IN / ANY / ALL / SOME subqueries');
    expect(prompt).toContain('ORDER BY MAX(o.ordered_at) DESC');
    expect(prompt).toContain('add a LIMIT');
    expect(prompt).toContain('`backticks`');
    expect(prompt).not.toContain('ILIKE');
  });
});

test.describe('combineAnswers', () => {
  const answer = (name: string, columns: string[], rows: unknown[][], extra = {}) => ({
    dataSourceId: name,
    dataSourceName: name,
    explanation: '',
    sql: 'SELECT 1',
    columns,
    rows,
    truncated: false,
    ...extra,
  });

  test('merges answers with the same columns, tagging each row with its connection', () => {
    const combined = combineAnswers([
      answer('Shop', ['name', 'stock'], [['Mouse', 10]]),
      answer('Warehouse', ['name', 'stock'], [['Keyboard', 4]], { truncated: true }),
    ]);
    expect(combined).toEqual({
      columns: ['Connection', 'name', 'stock'],
      rows: [
        ['Shop', 'Mouse', 10],
        ['Warehouse', 'Keyboard', 4],
      ],
      truncated: true,
    });
  });

  test('leaves failed and unanswerable connections out of the merge', () => {
    const combined = combineAnswers([
      answer('Shop', ['name'], [['Mouse']]),
      answer('Warehouse', ['name'], [['Keyboard']]),
      { dataSourceId: 'A', dataSourceName: 'Archive', explanation: 'No products', sql: '', unanswerable: true, error: 'No products' },
      { dataSourceId: 'B', dataSourceName: 'Broken', explanation: '', sql: 'SELECT 1', error: 'Timed out' },
    ]);
    expect(combined?.rows).toEqual([
      ['Shop', 'Mouse'],
      ['Warehouse', 'Keyboard'],
    ]);
  });

  test('merges different columns into one table, leaving the missing cells empty', () => {
    const combined = combineAnswers([
      answer('Shop', ['name', 'stock'], [['Mouse', 10]]),
      answer('Warehouse', ['Stock', 'Name', 'location'], [[4, 'Keyboard', 'B-12']]),
    ]);
    expect(combined).toEqual({
      columns: ['Connection', 'name', 'stock', 'location'],
      rows: [
        ['Shop', 'Mouse', 10, null],
        ['Warehouse', 'Keyboard', 4, 'B-12'],
      ],
      truncated: false,
    });
  });

  test('keeps a repeated column name apart within one result', () => {
    const combined = combineAnswers([
      answer('Shop', ['count', 'count'], [[1, 2]]),
      answer('Warehouse', ['count'], [[3]]),
    ]);
    expect(combined?.columns).toEqual(['Connection', 'count', 'count']);
    expect(combined?.rows).toEqual([
      ['Shop', 1, 2],
      ['Warehouse', 3, null],
    ]);
  });

  test('"top N" sorts the rows of every connection together and keeps N in total', () => {
    const combined = combineAnswers(
      [
        answer('Shop', ['product_name', 'total_quantity_sold'], [['Mouse', '90'], ['Pad', '40'], ['Cable', '5']]),
        answer('Warehouse', ['product_name', 'total_quantity_sold'], [['Keyboard', '120'], ['Screen', null], ['Hub', '9']]),
      ],
      { orderBy: 'total_quantity_sold', descending: true, limit: 4 },
    );
    // Numeric text compares as numbers ('120' > '90'); empty cells go last.
    expect(combined?.rows).toEqual([
      ['Warehouse', 'Keyboard', '120'],
      ['Shop', 'Mouse', '90'],
      ['Shop', 'Pad', '40'],
      ['Warehouse', 'Hub', '9'],
    ]);
  });

  test('an order on an unknown column leaves the rows as they came, still cut to the limit', () => {
    const combined = combineAnswers(
      [answer('Shop', ['name'], [['B'], ['A']]), answer('Warehouse', ['name'], [['C']])],
      { orderBy: 'missing', descending: false, limit: 2 },
    );
    expect(combined?.rows).toEqual([
      ['Shop', 'B'],
      ['Shop', 'A'],
    ]);
  });

  test('does not merge when only one connection answered', () => {
    expect(combineAnswers([answer('Shop', ['name'], [['Mouse']])])).toBeNull();
    expect(
      combineAnswers([
        answer('Shop', ['name'], [['Mouse']]),
        { dataSourceId: 'B', dataSourceName: 'Broken', explanation: '', sql: '', error: 'Timed out' },
      ]),
    ).toBeNull();
  });
});

test.describe('shared result columns (several connections)', () => {
  test('without planned columns the prompt lets the AI name them', () => {
    const prompt = buildPrompt(shop, 'Units sold per product', '2026-10-16');
    expect(prompt).toContain('Give result columns clear names with AS');
    expect(prompt).not.toContain('Return exactly these result columns');
  });

  test('with planned columns every query is asked for exactly those names', () => {
    const prompt = buildPrompt(shop, 'Units sold per product', '2026-10-16', 'mysql', ['product_name', 'total_quantity_sold']);
    expect(prompt).toContain('Return exactly these result columns, in this order, each named with AS exactly as written: product_name, total_quantity_sold.');
    expect(prompt).toContain('return NULL AS that name');
    expect(prompt).not.toContain('Give result columns clear names with AS');
  });

  test('the planning prompt sees only the question', () => {
    const prompt = buildColumnsPrompt('Units sold per product');
    expect(prompt).toContain('Question: Units sold per product');
    expect(prompt).not.toContain('public.orders');
  });

  test('planned names are cleaned before going into the SQL prompt', () => {
    expect(cleanColumns(['Product_Name', ' total_quantity_sold ', 'product_name'])).toEqual(['product_name', 'total_quantity_sold']);
    // Not snake_case identifiers: dropped, so nothing odd lands in an alias.
    expect(cleanColumns(['total; DROP TABLE x', '1st', 'with space', 'ok_name'])).toEqual(['ok_name']);
    expect(cleanColumns('nope')).toEqual([]);
    expect(cleanColumns(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'])).toHaveLength(8);
  });

  test('the planning prompt asks for the order and the total row count, and no rank column', () => {
    const prompt = buildColumnsPrompt('Top 10 best selling products');
    expect(prompt).toContain('No rank, position or row-number columns');
    expect(prompt).toContain('"top 10" → 10');
  });

  test('the plan keeps only an order on a planned column and a sane limit', () => {
    expect(
      cleanPlan({ columns: ['product_name', 'total_quantity_sold'], orderBy: 'Total_Quantity_Sold', descending: true, limit: 10 }),
    ).toEqual({ columns: ['product_name', 'total_quantity_sold'], orderBy: 'total_quantity_sold', descending: true, limit: 10 });
    expect(cleanPlan({ columns: ['name'], orderBy: 'sales_rank', descending: 'yes', limit: 0 })).toEqual({
      columns: ['name'],
      orderBy: null,
      descending: false,
      limit: null,
    });
    expect(cleanPlan({ columns: ['name'], orderBy: null, descending: false, limit: 2.5 }).limit).toBeNull();
    expect(cleanPlan({ columns: ['name'], orderBy: null, descending: false, limit: MAX_ROWS + 1 }).limit).toBeNull();
    expect(cleanPlan(null)).toEqual({ columns: [], orderBy: null, descending: false, limit: null });
  });
});
