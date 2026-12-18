import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const zephyrBase =
  'https://api.zephyr-cloud.io/v2/application/zephyrcloudio/zephyr-documentation/zephyr-cloud-docs';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function client(base, token, request) {
  return async (path, method = 'GET', body) => {
    assert.ok(token?.trim(), `Missing credentials for ${base}`);
    const response = await request(base + path, {
      method,
      headers: {
        authorization: `Bearer ${token.trim()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (
      response.status === 404 &&
      method === 'GET' &&
      path.startsWith('/environment/pr-')
    )
      return null;
    // Version detail can contain environment variables. Never log response bodies.
    if (!response.ok)
      throw new Error(`${method} ${path} failed (HTTP ${response.status})`);
    if (response.status === 204) return null;
    const data = await response.json();
    if (data?.value === false)
      throw new Error(`${method} ${path} was rejected`);
    return Object.hasOwn(data, 'value') ? data.value : data;
  };
}

function link(value) {
  const url = new URL(value);
  assert.ok(
    url.protocol === 'https:' && !url.username && !url.password,
    'Invalid preview URL',
  );
  return url.origin + '/';
}

async function publishedVersion(zephyr, sha, pause) {
  // The list can lag publication and omits the full commit hash.
  const seen = new Set();
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await pause(2000);
    const { entities } = await zephyr(
      '/versions?page=0&sortBy=published&sortOrder=desc',
    );
    for (const { id, deletedAt } of entities) {
      if (!uuid.test(id) || deletedAt || seen.has(id)) continue;
      const version = await zephyr(`/versions/${id}`);
      if (version.dependencyVersion?.commitHash !== sha) {
        seen.add(id);
        continue;
      }
      assert.equal(version.id, id, 'Unexpected version ID');
      const resolved = await zephyr(
        `/environment/condition/version?channel=version&value=${id}`,
      );
      assert.equal(
        resolved?.id,
        id,
        'Version condition did not resolve to the PR build',
      );
      return {
        url: link(version.remote_host),
        pin: {
          applicationVersionId: id,
          condition: {
            channel: 'version',
            value: { value: id, label: version.dependencyVersion.name ?? id },
          },
        },
      };
    }
  }
  throw new Error(`No published Zephyr version matches ${sha}`);
}

async function findComment(github, path, marker) {
  for (let page = 1; ; page++) {
    const comments = await github(`${path}?per_page=100&page=${page}`);
    const match = comments.find(
      (comment) =>
        comment.user?.login === 'github-actions[bot]' &&
        comment.body?.startsWith(marker),
    );
    if (match || comments.length < 100) return match;
  }
}

export async function preview(command, env, request = fetch, pause = sleep) {
  const { PR_NUMBER: number, HEAD_SHA: sha, GITHUB_REPOSITORY: repo } = env;
  assert.match(number, /^[1-9]\d*$/);
  assert.equal(repo, 'ZephyrCloudIO/zephyr-documentation');
  assert.ok(['check', 'deploy', 'cleanup'].includes(command));
  const cleanup = command === 'cleanup';
  if (!cleanup) assert.match(sha, /^[0-9a-f]{40}$/);
  const github = client(
    `https://api.github.com/repos/${repo}`,
    env.GITHUB_TOKEN,
    request,
  );
  const zephyr = client(zephyrBase, env.ZE_SECRET_TOKEN, request);
  const name = `pr-${number}`;
  const path = `/environment/${name}`;
  const owner = `zephyr-docs-preview:${name}`;
  const marker = `<!-- ${owner} -->`;
  const comments = `/issues/${number}/comments`;

  async function current() {
    const { state, head } = await github(`/pulls/${number}`);
    return (
      head?.repo?.full_name === repo &&
      !!head.ref &&
      !head.ref.startsWith('release-please--') &&
      (cleanup ? state === 'closed' : state === 'open' && head.sha === sha)
    );
  }

  async function readEnvironment() {
    const entry = await zephyr(path);
    if (!entry || entry.deletedAt) return null;
    assert.ok(
      entry.name === name &&
        entry.description === owner &&
        entry.isDefault === false &&
        !entry.locked &&
        !entry.protected &&
        entry.type !== 'production',
      `Refusing to modify unowned or protected ${name}`,
    );
    return entry;
  }

  if (!(await current())) return false;
  if (command === 'check') return true;

  let comment = await findComment(github, comments, marker);
  async function post(message) {
    const body = `${marker}\n### Zephyr docs preview\n\n${message}`;
    if (body === comment?.body) return;
    comment = comment
      ? await github(`/issues/comments/${comment.id}`, 'PATCH', { body })
      : await github(comments, 'POST', { body });
  }

  if (cleanup) {
    if (!comment) return false;
    const existing = await readEnvironment();
    if (!(await current())) return false;
    if (existing) await zephyr(path, 'DELETE');
    await post(`Removed \`${name}\`.`);
    return true;
  }

  const { pin, url } = await publishedVersion(zephyr, sha, pause);
  const assigned = (entry) =>
    entry?.applicationVersionId === pin.applicationVersionId &&
    entry.condition?.channel === 'version' &&
    entry.condition.value?.value === pin.applicationVersionId;
  let entry = await readEnvironment();
  if (!(await current())) return false;
  // Record ownership before creation, even if this run stops during deployment.
  if (!comment) await post(`Preparing \`${name}\` for \`${sha.slice(0, 8)}\`.`);
  if (!entry) {
    await zephyr('/environment', 'POST', {
      name,
      description: owner,
      isDefault: false,
      ...pin,
    });
    entry = await readEnvironment();
    assert.ok(entry, `Zephyr did not create ${name}`);
  }
  // Creation can leave the assignment pending. Update existing previews in place.
  if (!assigned(entry)) {
    await zephyr(path, 'POST', pin);
    for (let attempt = 0; attempt < 10; attempt++) {
      if (attempt) await pause(2000);
      entry = await readEnvironment();
      if (assigned(entry)) break;
    }
  }
  assert.ok(assigned(entry), `Deployment of ${name} did not converge`);
  if (!(await current())) return false;
  await post(
    `[Open ${name}](${link(entry.remote_host ?? entry.url)}) · [Immutable build for \`${sha.slice(0, 8)}\`](${url})`,
  );
  return true;
}

if (import.meta.main) {
  const command = process.argv[2];
  const proceed = await preview(command, process.env);
  if (command === 'check')
    appendFileSync(process.env.GITHUB_OUTPUT, `proceed=${proceed}\n`);
  console.log(
    `PR #${process.env.PR_NUMBER} ${command} ${proceed ? 'complete' : 'skipped'}`,
  );
}
