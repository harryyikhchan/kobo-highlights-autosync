#!/usr/bin/env python3
"""Create a fixture KoboReader.sqlite mimicking the real schema subset."""
import sqlite3, sys, os

path = sys.argv[1] if len(sys.argv) > 1 else "fixture.sqlite"
if os.path.exists(path):
    os.remove(path)
db = sqlite3.connect(path)
db.executescript("""
CREATE TABLE Bookmark (
  BookmarkID TEXT PRIMARY KEY, VolumeID TEXT, ContentID TEXT,
  Text TEXT, Annotation TEXT, Type TEXT,
  DateCreated TEXT, DateModified TEXT, Hidden TEXT);
CREATE TABLE content (
  ContentID TEXT PRIMARY KEY, ContentType INTEGER,
  Title TEXT, Attribution TEXT);
INSERT INTO content VALUES
  ('vol-1', 6, '娛樂之死 Amusing Ourselves to Death', 'Neil Postman'),
  ('vol-1-ch3', 9, '第三章', ''),
  ('vol-2', 6, '心流 Flow', 'Mihaly Csikszentmihalyi');
INSERT INTO Bookmark VALUES
  ('bm-1','vol-1','vol-1-ch3','媒介即隱喻。','這句很重要','highlight',
   '2026-12-20T10:00:00','2026-12-20T10:00:00','false'),
  ('bm-2','vol-2','vol-2','專注帶嚟心流。',NULL,'highlight',
   '2026-12-21T11:00:00','2026-12-21T11:00:00','false'),
  ('bm-hidden','vol-1','vol-1-ch3','已刪除嘅劃線',NULL,'highlight',
   '2026-12-20T09:00:00','2026-12-20T09:00:00','true'),
  ('bm-empty','vol-1','vol-1-ch3','   ',NULL,'bookmark',
   '2026-12-20T08:00:00','2026-12-20T08:00:00','false');
""")
db.commit(); db.close()
print("fixture written:", path)
