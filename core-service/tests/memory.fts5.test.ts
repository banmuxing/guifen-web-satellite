import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { openDatabase } from "../src/database.js";

const databases: ReturnType<typeof openDatabase>[] = [];

function quoteFtsPhrase(value: string): string {
  return '"' + value.replaceAll('"', '""') + '"';
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe("SQLite FTS5 trigram runtime capability", () => {
  it("creates, indexes, queries and drops a temporary trigram virtual table", () => {
    const database = openDatabase(":memory:");
    databases.push(database);

    database.exec("CREATE VIRTUAL TABLE temp.memory_fts_probe USING fts5(principal_id UNINDEXED, memory_id UNINDEXED, content, tokenize='trigram')");
    const insert = database.prepare("INSERT INTO memory_fts_probe (principal_id, memory_id, content) VALUES (?, ?, ?)");
    insert.run("principal-a", "memory-a", "桂芬儿喜欢使用 Unraid 服务器");
    insert.run("principal-b", "memory-b", "桂芬儿正在学习 Docker");

    const search = database.prepare("SELECT memory_id FROM memory_fts_probe WHERE memory_fts_probe MATCH ? AND principal_id = ? ORDER BY memory_id");
    const hits = search.all(quoteFtsPhrase("桂芬儿"), "principal-a") as Array<{ memory_id: string }>;
    assert.deepEqual(hits.map(row => row.memory_id), ["memory-a"]);

    const shortQuery = search.all(quoteFtsPhrase("桂芬"), "principal-a") as Array<{ memory_id: string }>;
    assert.deepEqual(shortQuery, []);

    const operatorLikeInput = search.all(quoteFtsPhrase('桂芬儿" OR *'), "principal-a") as Array<{ memory_id: string }>;
    assert.deepEqual(operatorLikeInput, []);

    database.exec("DROP TABLE memory_fts_probe");
  });

  it("keeps FTS phrase construction literal for punctuation and operator-like input", () => {
    assert.equal(quoteFtsPhrase('a" OR b'), '"a"" OR b"');
    assert.equal(quoteFtsPhrase("AND (OR) *"), '"AND (OR) *"');
  });
});
