-- migrator test fixture: a second statement list that depends on the first migration
CREATE TABLE fixture_two (id integer PRIMARY KEY REFERENCES fixture_one (id));
INSERT INTO fixture_two VALUES (1);
