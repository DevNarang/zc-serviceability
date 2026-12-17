// Airtable automation script: asks GitHub to rebuild the Sales Serviceability dashboard.
// Setup: in the automation's "Run a script" step, add a secret named GITHUB_TOKEN
// (a fine-grained GitHub token with access to DevNarang/zc-serviceability only,
// permission "Actions: Read and write"). Then paste this script.
const token = input.secret('GITHUB_TOKEN');
const res = await fetch('https://api.github.com/repos/DevNarang/zc-serviceability/actions/workflows/refresh.yml/dispatches', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  },
  body: JSON.stringify({ ref: 'main' }),
});
if (res.status !== 204) {
  throw new Error(`GitHub did not start the refresh: HTTP ${res.status} ${await res.text()}`);
}
console.log('Dashboard refresh started');
