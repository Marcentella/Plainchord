import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTab } from "./parseTab.ts";
import { EXERCISES, EXERCISE_GROUPS, buildExercise, isExerciseId } from "./exercises.ts";

const guide = JSON.parse(readFileSync(new URL("../data/guide.json", import.meta.url), "utf8"));
const es = JSON.parse(readFileSync(new URL("../i18n/es.json", import.meta.url), "utf8"));

test("every exercise parses cleanly and every bar of its rhythm adds up to 4/4", () => {
  for (const { id } of EXERCISES) {
    const { text, tab } = buildExercise(id, id);
    const parsed = parseTab(text);
    assert.ok(parsed.ok, id);
    if (!parsed.ok) continue;
    assert.equal(parsed.ignoredChars, 0, id);
    assert.equal(parsed.skippedBlocks, 0, id);
    const perBar = new Map<number, number>();
    for (const beat of tab.beats) {
      assert.ok(beat.duration! > 0, `${id}: beat ${beat.position} has no length`);
      perBar.set(beat.bar, (perBar.get(beat.bar) ?? 0) + beat.duration!);
    }
    assert.ok([...perBar.values()].every((sum) => sum === 4), `${id}: ${[...perBar.values()]}`);
  }
});

test("each exercise carries the technique it's there to practice", () => {
  const techniques = (id: Parameters<typeof buildExercise>[0]) =>
    new Set(buildExercise(id, "").tab.beats.flatMap((b) => b.notes.flatMap((n) => n.techniques)));
  assert.deepEqual([...techniques("ligados")].sort(), ["h", "p"]);
  assert.ok(techniques("slides").has("/"));
  assert.ok(techniques("bends").has("b"));
  assert.deepEqual([...techniques("recorrido")].sort(), ["/", "b", "h", "p", "~"]);
  const bends = buildExercise("bends", "").tab.beats.flatMap((b) => b.notes).filter((n) => n.techniques.includes("b"));
  assert.ok(bends.every((n) => n.bendTo === n.fret! + 2), "every bend is a whole step, to the fret played just before it");
});

test("the strumming exercise strums whole chords, down and up", () => {
  const { tab } = buildExercise("rasgueo", "");
  assert.ok(tab.beats.every((b) => b.strum && b.notes.length >= 4));
  assert.deepEqual(tab.beats.slice(0, 6).map((b) => b.strum), ["down", "down", "up", "up", "down", "up"]);
});

test("the example keeps its original tempo, rhythm and closing Am", () => {
  const { tab } = buildExercise("recorrido", "");
  assert.equal(tab.tempo, 80);
  assert.equal(tab.beats.length, 31);
  assert.equal(tab.beats.at(-1)!.notes.length, 5);
});

test("every exercise has a group, a name and a description, and links only to real Guía articles", () => {
  for (const { id, group, guide: article } of EXERCISES) {
    assert.ok(EXERCISE_GROUPS.includes(group), id);
    assert.ok(es[`exercise.${id}.title`] && es[`exercise.${id}.body`], `${id}: missing i18n`);
    if (article) assert.ok(guide.articles[article], `${id}: no Guía article ${article}`);
  }
  for (const group of EXERCISE_GROUPS) assert.ok(es[`exercise.group.${group}`], group);
});

test("Guía practice links point at real exercises", () => {
  for (const [slug, article] of Object.entries<{ blocks: { type: string; ids?: string[] }[] }>(guide.articles)) {
    for (const block of article.blocks.filter((b) => b.type === "exercises")) {
      for (const id of block.ids!) assert.ok(isExerciseId(id), `${slug}: ${id}`);
    }
  }
});
