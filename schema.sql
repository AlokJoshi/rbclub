CREATE TABLE sqlite_sequence(name,seq);
CREATE TABLE IF NOT EXISTS "mailinglist" (
	"id"	INTEGER NOT NULL,
	"name"	TEXT NOT NULL,
	"description"	TEXT,
	PRIMARY KEY("id" AUTOINCREMENT)
);
CREATE TABLE IF NOT EXISTS "guestinquiry" (
	"id"	INTEGER NOT NULL,
	"firstname"	TEXT,
	"lastname"	TEXT,
	"email"	TEXT,
	"phone"	TEXT,
	"acbl"	TEXT,
	"visitdate"	TEXT,
	"message"	TEXT,
	PRIMARY KEY("id" AUTOINCREMENT)
);
CREATE TABLE sessions (sid PRIMARY KEY, expired, sess);
CREATE TABLE IF NOT EXISTS "announcement" (
	"id"	INTEGER,
	"playerid"	INTEGER,
	"title"	TEXT,
	"announcement"	TEXT,
	"displaytill"	INTEGER,
	"del"	INTEGER,
	"priority"	INTEGER,
	PRIMARY KEY("id" AUTOINCREMENT),
	CONSTRAINT "playeridfk" FOREIGN KEY("playerid") REFERENCES "player"("id")
);
CREATE TABLE IF NOT EXISTS "player" (
	"id"	INTEGER NOT NULL,
	"first"	TEXT,
	"last"	TEXT,
	"phone"	TEXT,
	"email"	TEXT,
	"dob_month"	INTEGER,
	"dob_date"	INTEGER,
	"ice_phone"	TEXT,
	"ice_relation"	TEXT,
	"image_path"	TEXT,
	"m1"	INTEGER,
	"t1"	INTEGER,
	"f1"	INTEGER,
	"ug"	INTEGER,
	"director"	INTEGER,
	"acblnumber"	TEXT,
	"username"	TEXT,
	"password"	TEXT,
	"reset_token"	TEXT,
	"reset_token_expires"	INTEGER,
	"position"	TEXT,
	"dateplayingconfirmed"	TEXT,
	"dateplayingconfirmedby"	TEXT,
	UNIQUE("first","last"),
	PRIMARY KEY("id" AUTOINCREMENT),
	UNIQUE("username")
);
CREATE TABLE IF NOT EXISTS "potm" (
	"id"	INTEGER NOT NULL,
	"potmmonth"	INTEGER,
	"potmyear"	INTEGER,
	"playerid"	INTEGER,
	"comment"	TEXT,
	"potmplayerid"	INTEGER,
	PRIMARY KEY("id" AUTOINCREMENT),
	CONSTRAINT "UniqueKey" UNIQUE("potmmonth","potmyear","playerid"),
	CONSTRAINT "playeridfk" FOREIGN KEY("playerid") REFERENCES "player"("id"),
	CONSTRAINT "potmplayeridfk" FOREIGN KEY("potmplayerid") REFERENCES "player"("id")
);
CREATE TABLE IF NOT EXISTS "blogs" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  playerid INTEGER,
  createddate TEXT,
  title TEXT,
  blog TEXT,
  UNIQUE(playerid, title),
  FOREIGN KEY(playerid) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "blogcomments" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  blogid INTEGER,
  playerid INTEGER,
  comment TEXT,
  createddate TEXT,
  FOREIGN KEY(blogid) REFERENCES blogs(id) ON DELETE CASCADE,
  FOREIGN KEY(playerid) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "celebration" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  createdbyplayerid INTEGER NOT NULL,
  celebrationname INTEGER NOT NULL,
  celebrationdate TEXT,
  celebrationdescription TEXT,
  archive INTEGER DEFAULT 0,
  CONSTRAINT celname UNIQUE(celebrationname),
  CONSTRAINT playeridfk FOREIGN KEY(createdbyplayerid) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "celebrationimages" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  celebrationid INTEGER NOT NULL,
  image_path TEXT NOT NULL,
  archive INTEGER DEFAULT 0,
  CONSTRAINT celidfk FOREIGN KEY(celebrationid) REFERENCES celebration(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "convention_cards" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_by INTEGER NOT NULL,
  card_name TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  favorite BOOLEAN,
  FOREIGN KEY(created_by) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "convention_card_shares" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL,
  shared_with INTEGER NOT NULL,
  permission_level TEXT DEFAULT 'view',
  FOREIGN KEY(card_id) REFERENCES convention_cards(id) ON DELETE CASCADE,
  FOREIGN KEY(shared_with) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "emails" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  messageid TEXT,
  sentbyplayerid INTEGER,
  senttoemail TEXT,
  sentdate TEXT,
  subject TEXT,
  emailtext TEXT,
  accepted TEXT,
  delivered TEXT,
  storagekey TEXT,
  reply TEXT,
  CONSTRAINT playerfk FOREIGN KEY(sentbyplayerid) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "emaildetails" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  emailid INTEGER,
  senttoplayerid INTEGER,
  sentoemailaddress TEXT,
  emailstatus TEXT,
  CONSTRAINT emailfk FOREIGN KEY(emailid) REFERENCES emails(id) ON DELETE CASCADE,
  CONSTRAINT playerfk FOREIGN KEY(senttoplayerid) REFERENCES player(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "mailinglistdetails" (
  id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  playerid INTEGER,
  mailinglistid INTEGER,
  CONSTRAINT mailinglistid_fk FOREIGN KEY(mailinglistid) REFERENCES mailinglist(id) ON DELETE CASCADE,
  CONSTRAINT playerid_fk FOREIGN KEY(playerid) REFERENCES player(id) ON DELETE CASCADE
);
