-- Separate from the disposable probe database. Apply once to an empty rehearsal DB.
CREATE TABLE host_health (
  host TEXT PRIMARY KEY, boot TEXT NOT NULL, seen INTEGER NOT NULL, well INTEGER NOT NULL
);
CREATE TABLE leadership (
  id INTEGER PRIMARY KEY CHECK(id=1), host TEXT, boot TEXT, beat INTEGER, generation INTEGER NOT NULL
);
INSERT INTO leadership(id,generation) VALUES(1,0);
CREATE TABLE rehearsal (
  request TEXT PRIMARY KEY, mint TEXT NOT NULL, synthetic INTEGER NOT NULL,
  ready_until INTEGER, grant_id TEXT, resolver TEXT,
  plan TEXT, due INTEGER, version INTEGER NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0,
  CHECK(plan IS NULL OR json_valid(plan))
);
CREATE UNIQUE INDEX active_coin ON rehearsal(mint) WHERE synthetic=1 AND finished=0;
CREATE INDEX pending_due ON rehearsal(due) WHERE finished=0;
CREATE TABLE crank_record (
  kind TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
  PRIMARY KEY(kind,key)
);
CREATE TABLE sponsored (
  message TEXT PRIMARY KEY, wallet TEXT NOT NULL, lamports INTEGER NOT NULL CHECK(lamports>=0),
  atas INTEGER NOT NULL CHECK(atas>=0), at REAL NOT NULL
);
CREATE INDEX recent_sponsored ON sponsored(at);
CREATE TABLE crank_session (
  request TEXT NOT NULL REFERENCES rehearsal(request), host TEXT NOT NULL CHECK(host IN ('a','b')),
  window INTEGER NOT NULL, session TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
  issued INTEGER NOT NULL DEFAULT (unixepoch()), boot TEXT, seq INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(request,host,window)
);
CREATE UNIQUE INDEX single_resolver_run ON rehearsal(synthetic) WHERE synthetic=1 AND finished=0;
CREATE TABLE incidents (request TEXT NOT NULL, issue TEXT NOT NULL, retry INTEGER, PRIMARY KEY(request,issue));
