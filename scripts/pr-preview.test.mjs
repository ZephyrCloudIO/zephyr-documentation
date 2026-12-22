import assert from 'node:assert/strict';
import test from 'node:test';
import { preview } from './pr-preview.mjs';

const repo = 'ZephyrCloudIO/zephyr-documentation';
const sha = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: repo,
  PR_NUMBER: '42',
  HEAD_SHA: sha,
  GITHUB_TOKEN: 'github',
  ZE_SECRET_TOKEN: 'zephyr',
};
const head = { ref: 'docs', repo: { full_name: repo }, sha };
const open = { state: 'open', head };
const closed = { state: 'closed', head };
const id = '12345678-1234-4123-8123-123456789abc';
const old = '00000000-0000-4000-8000-000000000000';
const owner = 'zephyr-docs-preview:pr-42';
const marker = `<!-- ${owner} -->`;
const comment = {
  id: 17,
  user: { login: 'github-actions[bot]' },
  body: marker,
};
const pin = {
  applicationVersionId: id,
  condition: { channel: 'version', value: { value: id, label: '1.0.0' } },
};
const entry = {
  name: 'pr-42',
  description: owner,
  isDefault: false,
  remote_host: 'https://pr-42.example.com',
  ...pin,
};
const version = {
  id,
  dependencyVersion: { commitHash: sha, name: '1.0.0' },
  remote_host: 'https://immutable.example.com',
};
const pull = 'GET /pulls/42';
const comments = 'GET /issues/42/comments?per_page=100&page=1';
const patch = 'PATCH /issues/comments/17';
const list = 'GET /versions?page=0&sortBy=published&sortOrder=desc';
const read = 'GET /environment/pr-42';
const resolveVersion = [
  [list, { entities: [{ id }] }],
  [`GET /versions/${id}`, version],
  [
    `GET /environment/condition/version?channel=version&value=${id}`,
    { value: { id } },
  ],
];

// Fail on unexpected requests, including any write after a guard rejects the run.
async function run(command, steps, options = env) {
  const writes = [];
  const request = async (url, { method, headers, body, redirect }) => {
    const [expected, result] = steps.shift() ?? [];
    const github = url.startsWith('https://api.github.com/');
    const base = github
      ? `https://api.github.com/repos/${repo}`
      : 'https://api.zephyr-cloud.io/v2/application/zephyrcloudio/zephyr-documentation/zephyr-cloud-docs';
    assert.equal(redirect, 'error');
    assert.equal(
      headers.authorization,
      github ? 'Bearer github' : 'Bearer zephyr',
    );
    assert.equal(`${method} ${url}`, expected?.replace(' /', ` ${base}/`));
    if (body) writes.push(JSON.parse(body));
    return typeof result === 'number'
      ? new Response(null, { status: result })
      : Response.json(result);
  };
  const proceed = await preview(command, options, request, async () => {});
  assert.deepEqual(steps, []);
  return { proceed, writes };
}

test('only the current open head of an eligible branch can build', async () => {
  assert.equal((await run('check', [[pull, open]])).proceed, true);
  for (const pr of [
    closed,
    { ...open, head: { ...head, sha: 'b'.repeat(40) } },
    { ...open, head: { ...head, ref: 'release-please--branches--main' } },
    { ...open, head: { ...head, repo: { full_name: 'fork/docs' } } },
  ]) {
    assert.equal((await run('deploy', [[pull, pr]])).proceed, false);
  }
  await assert.rejects(
    run('cleanup', [], { ...env, PR_NUMBER: '../production' }),
    /match/,
  );
  await assert.rejects(run('cleanup', [[pull, 403]]), /HTTP 403/);
});

test('records intent, pins the exact head, waits for assignment and posts both links', async () => {
  const { writes } = await run('deploy', [
    [pull, open],
    [comments, []],
    [list, { entities: [{ id: old }] }],
    [
      `GET /versions/${old}`,
      { dependencyVersion: { commitHash: 'b'.repeat(40) } },
    ],
    ...resolveVersion,
    [read, 404],
    [pull, open],
    ['POST /issues/42/comments', comment],
    ['POST /environment', { value: true }],
    [read, { value: { ...entry, applicationVersionId: null } }],
    ['POST /environment/pr-42', { value: true }],
    [read, { value: { ...entry, applicationVersionId: null } }],
    [read, { value: entry }],
    [pull, open],
    [patch, comment],
  ]);
  assert.ok(writes[0].body.startsWith(marker));
  assert.deepEqual(writes[1], {
    name: 'pr-42',
    description: owner,
    isDefault: false,
    ...pin,
  });
  assert.deepEqual(writes[2], pin);
  assert.equal(
    writes[3].body,
    `${marker}\n### Zephyr docs preview\n\n[Open pr-42](https://pr-42.example.com/) · [Immutable build for \`aaaaaaaa\`](https://immutable.example.com/)`,
  );
});

test('repins in place and updates the existing comment across pages', async () => {
  await run('deploy', [
    [pull, open],
    [comments, Array.from({ length: 100 }, () => ({}))],
    [comments.replace(/1$/, '2'), [comment]],
    ...resolveVersion,
    [read, { ...entry, applicationVersionId: old }],
    [pull, open],
    ['POST /environment/pr-42', 204],
    [read, entry],
    [pull, open],
    [patch, comment],
  ]);
});

test('does not publish a stale, missing or misresolved build', async () => {
  const start = [
    [pull, open],
    [comments, [comment]],
  ];
  await run('deploy', [
    ...start,
    ...resolveVersion,
    [read, entry],
    [pull, closed],
  ]);
  await assert.rejects(
    run('deploy', [
      ...start,
      ...Array.from({ length: 6 }, () => [list, { entities: [] }]),
    ]),
    /No published/,
  );
  await assert.rejects(
    run('deploy', [
      ...start,
      ...resolveVersion.slice(0, 2),
      [resolveVersion[2][0], { id: old }],
    ]),
    /condition/,
  );
  await assert.rejects(
    run('deploy', [
      ...start,
      ...resolveVersion,
      [read, { ...entry, applicationVersionId: old }],
      [pull, open],
      ['POST /environment/pr-42', 204],
      ...Array.from({ length: 10 }, () => [
        read,
        { ...entry, applicationVersionId: old },
      ]),
    ]),
    /did not converge/,
  );
});

test('cleanup requires a bot-owned record and a still-closed PR', async () => {
  await run('cleanup', [[pull, open]]);
  await run('cleanup', [
    [pull, closed],
    [
      comments,
      [
        { ...comment, user: { login: 'contributor' } },
        { ...comment, body: '<!-- zephyr-docs-preview:pr-420 -->' },
      ],
    ],
  ]);
  await run('cleanup', [
    [pull, closed],
    [comments, [comment]],
    [read, entry],
    [pull, open],
  ]);
});

test('never deletes unrelated, protected or default environments', async () => {
  for (const change of [
    { name: 'production' },
    { description: 'someone else' },
    { isDefault: true },
    { protected: true },
    { locked: true },
    { type: 'production' },
  ]) {
    await assert.rejects(
      run('cleanup', [
        [pull, closed],
        [comments, [comment]],
        [read, { ...entry, ...change }],
      ]),
      /Refusing/,
    );
  }
});

test('a rejected deletion leaves the preview comment intact', async () => {
  await assert.rejects(
    run('cleanup', [
      [pull, closed],
      [comments, [comment]],
      [read, entry],
      [pull, closed],
      ['DELETE /environment/pr-42', { value: false }],
    ]),
    /rejected/,
  );
});

test('cleanup deletes only pr-42, retires the links and tolerates a second close', async () => {
  const { writes } = await run('cleanup', [
    [pull, closed],
    [comments, [comment]],
    [read, entry],
    [pull, closed],
    ['DELETE /environment/pr-42', 204],
    [patch, comment],
  ]);
  assert.match(writes[0].body, /Removed `pr-42`/);
  await run('cleanup', [
    [pull, closed],
    [comments, [{ ...comment, ...writes[0] }]],
    [read, 404],
    [pull, closed],
  ]);
});
