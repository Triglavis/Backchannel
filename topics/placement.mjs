import { titleTerms } from "./grouping.mjs";
import { indexStories, isReliable } from "./hierarchy.mjs";
import { INTERESTS } from "./interests.mjs";

export const PLACEMENT_LEVELS = new Set(["storyline", "theme"]);
export const PLACEMENT_MAX_BYTES = 1_200_000;
export const PLACEMENT_TERMS_PER_STORY = 12;
export const PLACEMENT_EVENT_POSTS = 12;
export const PLACEMENT_MIN_SHARED = 3;
export const ATTACH_MIN_SHARED = 1;
const utf8 = new TextEncoder();
const SHARE_PARAMETER = /^(?:smid|unlocked_article_code|syn-[\w-]+)$/i;

function domainOf(key) {
  return key.split("/")[0].replace(/^www\./, "");
}

function storyTerms(label, keys, titles) {
  const counts = new Map();
  for (const text of [label, ...keys.map((key) => titles.get(key))]) {
    if (typeof text !== "string") continue;
    for (const term of titleTerms(text)) counts.set(term, (counts.get(term) || 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1]).slice(0, PLACEMENT_TERMS_PER_STORY).map(([term]) => term).join(" ");
}

export function buildPlacement({ index, nodes = [], parents = [], attachments = [], filings = [], titles = new Map(), redirects = [], generatedAt, maxBytes = PLACEMENT_MAX_BYTES }) {
  const interests = INTERESTS.map(({ id }) => id);
  if (!index) return JSON.stringify({ version: 1, generatedAt: null, interests, nodes: [], stories: [], pages: [] });
  const filed = new Map(filings.filter(({ interest }) => interests.includes(interest)).map((row) => [row.node_id, row]));
  const byId = new Map(nodes.filter(({ level }) => PLACEMENT_LEVELS.has(level)).map((node) => {
    const filing = filed.get(node.id);
    return [node.id, filing && node.name && filing.name === node.name ? { ...node, interest: filing.interest } : node];
  }));
  const rows = new Map(parents.map((row) => [row.story_id, row]));
  const labels = new Map(index.topics.map(({ id, label }) => [id, label]));
  const eventTerms = new Map();
  for (const { story_id, storyline_id } of parents) {
    if (!storyline_id) continue;
    if (!eventTerms.has(storyline_id)) eventTerms.set(storyline_id, new Set());
    for (const term of titleTerms(labels.get(story_id) || "")) eventTerms.get(storyline_id).add(term);
  }
  const sharesTerms = (story, event) => {
    const terms = eventTerms.get(event);
    return Boolean(terms) && titleTerms(labels.get(story) || "").filter((term) => terms.has(term)).length >= ATTACH_MIN_SHARED;
  };
  const attached = new Map();
  for (const { story_id, storyline_id, judged_at } of attachments) {
    if (!byId.get(storyline_id)?.name || !sharesTerms(story_id, storyline_id)) continue;
    const current = attached.get(story_id);
    if (!current || judged_at > current.judged_at || (judged_at === current.judged_at && storyline_id < current.storyline_id)) {
      attached.set(story_id, { storyline_id, judged_at });
    }
  }
  const named = (id) => {
    let node = byId.get(id);
    for (let depth = 0; node && !node.name && depth < 4; depth++) node = byId.get(node.parent_id);
    return node?.name ? node.id : null;
  };
  const descendants = new Map();
  const postsOf = new Map(index.pages.map(({ key, posts }) => [key, Array.isArray(posts) ? posts : []]));
  const eventPosts = new Map();
  const stories = [];
  for (const [id, keys] of indexStories(index)) {
    const row = rows.get(id);
    const line = row ? row.storyline_id || attached.get(id)?.storyline_id || null : null;
    const event = byId.get(line);
    const interest = interests.indexOf(event?.name ? event.interest : row?.interest);
    if (interest < 0) continue;
    const pages = keys.map((key) => ({ domain: domainOf(key) }));
    for (let node = byId.get(line), depth = 0; node && depth < 4; node = byId.get(node.parent_id), depth++) {
      if (!descendants.has(node.id)) descendants.set(node.id, []);
      descendants.get(node.id).push(...pages);
      if (!eventPosts.has(node.id)) eventPosts.set(node.id, new Map());
      const threads = eventPosts.get(node.id);
      for (const key of keys) {
        for (const [thread, comments] of postsOf.get(key) || []) {
          if (typeof thread === "string" && Number.isFinite(comments) && comments > (threads.get(thread)?.comments ?? -1)) {
            threads.set(thread, { comments, story: stories.length });
          }
        }
      }
    }
    stories.push({ id, label: labels.get(id), keys, interest, parent: named(line), reliable: isReliable(pages),
      terms: storyTerms(labels.get(id), keys, titles) });
  }
  const reliable = new Map([...descendants].map(([id, pages]) => [id, isReliable(pages)]));
  const stamp = new Date(generatedAt).toISOString();
  const build = (count) => {
    const kept = stories.slice(0, count);
    const order = [];
    const position = new Map();
    const place = (id) => {
      if (id === null || position.has(id)) return;
      place(named(byId.get(id).parent_id));
      position.set(id, order.length);
      order.push(id);
    };
    for (const { parent } of kept) place(parent);
    const at = (id) => (id === null ? -1 : position.get(id));
    const seen = new Set();
    const pages = [];
    kept.forEach(({ keys }, story) => {
      for (const key of keys) {
        if (seen.has(key)) continue;
        seen.add(key);
        pages.push([key, story]);
      }
    });
    return JSON.stringify({
      version: 1, generatedAt: stamp, interests,
      nodes: order.map((id) => {
        const node = byId.get(id);
        const posts = [...(eventPosts.get(id) || [])].filter(([, { story }]) => story < kept.length)
          .sort((left, right) => right[1].comments - left[1].comments || (left[0] < right[0] ? -1 : 1))
          .slice(0, PLACEMENT_EVENT_POSTS).map(([thread, { comments, story }]) => [thread, comments, story]);
        return [id, node.level, node.name, at(named(node.parent_id)), interests.indexOf(node.interest), reliable.get(id) ? 1 : 0, posts];
      }),
      stories: kept.map(({ id, label, parent, interest, reliable: alone, terms }) => [id, label, at(parent), interest, alone ? 1 : 0, terms]),
      pages,
      redirects: redirects.filter(({ from_id, to_id }) => from_id !== to_id && position.has(to_id)).map(({ from_id, to_id }) => [from_id, to_id]),
    });
  };
  const fits = (body) => utf8.encode(body).byteLength <= maxBytes;
  const full = build(stories.length);
  if (fits(full)) return full;
  let low = 0;
  let high = stories.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(build(middle))) low = middle;
    else high = middle - 1;
  }
  return build(low);
}

const lookups = new WeakMap();

function shareFreeKey(key) {
  const at = key.indexOf("?");
  if (at < 0) return key;
  const params = new URLSearchParams(key.slice(at + 1));
  for (const name of new Set(params.keys())) {
    if (SHARE_PARAMETER.test(name) || (name.toLowerCase() === "cmp" && params.getAll(name).every((value) => /^share[_-]/i.test(value)))) params.delete(name);
  }
  const rest = params.toString();
  return key.slice(0, at) + (rest ? "?" + rest : "");
}

function lookup(placement) {
  if (!lookups.has(placement)) {
    const keys = new Map();
    const loose = new Map();
    const pages = new Array(placement.stories.length).fill(0);
    for (const [key, story] of placement.pages) {
      if (!keys.has(key)) keys.set(key, story);
      if (!loose.has(shareFreeKey(key))) loose.set(shareFreeKey(key), story);
      pages[story]++;
    }
    lookups.set(placement, { keys, loose, pages, terms: placement.stories.map((story) => story[5].split(" ").filter(Boolean)) });
  }
  return lookups.get(placement);
}

export function placePage(placement, { key, title } = {}) {
  if (!placement?.stories?.length) return null;
  const { keys, loose, pages, terms } = lookup(placement);
  let story = -1;
  if (typeof key === "string") story = keys.has(key) ? keys.get(key) : loose.get(shareFreeKey(key)) ?? -1;
  if (story < 0 && typeof title === "string") {
    const wanted = new Set(titleTerms(title));
    let best = null;
    if (wanted.size >= PLACEMENT_MIN_SHARED) {
      terms.forEach((list, index) => {
        const shared = list.filter((term) => wanted.has(term)).length;
        if (shared < PLACEMENT_MIN_SHARED) return;
        if (!best || shared > best.shared || (shared === best.shared && pages[index] > best.pages)) best = { index, shared, pages: pages[index] };
      });
    }
    story = best ? best.index : -1;
  }
  if (story < 0 || !placement.stories[story]) return null;
  const path = [];
  for (let node = placement.stories[story][2]; node >= 0 && node < placement.nodes.length; node = placement.nodes[node][3]) {
    if (path.length && node >= path.at(-1)) break;
    path.push(node);
  }
  const opening = path.find((node) => placement.nodes[node][1] === "storyline" && placement.nodes[node][5] === 1);
  return { story, path, openingNode: opening ?? null, storyReliable: placement.stories[story][4] === 1 };
}
