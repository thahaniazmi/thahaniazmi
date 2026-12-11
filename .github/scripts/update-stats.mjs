import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'thahaniazmi';
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const OUTPUT_PATH = path.resolve(process.cwd(), 'assets', 'stats.svg');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDate(isoDate) {
  const [, m, d] = isoDate.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

function formatFullDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

function computeStreaks(days) {
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let run = 0;
  let runStart = null;

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }

  // Current streak: check from today (or yesterday if today has 0) backwards
  let current = 0;
  let currStart = null;
  let currEnd = null;
  let idx = days.length - 1;

  if (idx >= 0 && days[idx].contributionCount === 0) {
    idx -= 1;
  }
  while (idx >= 0 && days[idx].contributionCount > 0) {
    if (current === 0) currEnd = days[idx].date;
    currStart = days[idx].date;
    current += 1;
    idx -= 1;
  }

  return {
    current,
    currRange: current > 0 ? `${formatShortDate(currStart)} - ${formatShortDate(currEnd)}` : 'No active streak',
    longest,
    longestRange: longest > 0 ? `${formatShortDate(longestStart)} - ${formatShortDate(longestEnd)}` : '—',
  };
}

async function fetchStats() {
  if (!TOKEN) {
    throw new Error('Missing GITHUB_TOKEN or GH_TOKEN environment variable.');
  }

  const query = `
    query($login: String!) {
      user(login: $login) {
        createdAt
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                contributionCount
                date
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          nodes {
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'thahaniazmi-profile-stats',
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const calendar = user.contributionsCollection.contributionCalendar;
  const days = calendar.weeks.flatMap((w) => w.contributionDays);
  const streaks = computeStreaks(days);

  let totalStars = 0;
  const langTotals = new Map();

  for (const repo of user.repositories.nodes) {
    totalStars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const prev = langTotals.get(edge.node.name) || { name: edge.node.name, color: edge.node.color || '#C8A9DF', size: 0 };
      prev.size += edge.size;
      langTotals.set(edge.node.name, prev);
    }
  }

  const top3 = [...langTotals.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 3);
  const top3Sum = top3.reduce((acc, l) => acc + l.size, 0) || 1;
  const languages = top3.map((l) => ({
    name: l.name,
    color: l.color,
    pct: ((l.size / top3Sum) * 100).toFixed(1),
  }));

  const createdDate = user.createdAt.slice(0, 10);

  return {
    totalStars,
    totalContributions: calendar.totalContributions,
    contribRange: `${formatFullDate(createdDate)} - Present`,
    currentStreak: streaks.current,
    currRange: streaks.currRange,
    longestStreak: streaks.longest,
    longestRange: streaks.longestRange,
    languages,
  };
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function renderSvg(stats) {
  const barWidth = 124;
  const barX = 694;
  let cursorX = barX;
  const barSegments = stats.languages.map((lang, idx) => {
    const w = idx === stats.languages.length - 1
      ? Math.max(0, barX + barWidth - cursorX)
      : Math.round((parseFloat(lang.pct) / 100) * barWidth * 10) / 10;
    const rect = `<rect x="${cursorX}" y="58" width="${w}" height="6" fill="${escapeXml(lang.color)}" />`;
    cursorX += w;
    return rect;
  }).join('\n    ');

  const langRows = stats.languages.map((lang, idx) => {
    const y = 86 + idx * 22;
    return `
    <circle cx="700" cy="${y - 4}" r="4" fill="${escapeXml(lang.color)}" />
    <text x="710" y="${y}" fill="#E5E7EB" font-size="12" font-weight="500">${escapeXml(lang.name)}</text>
    <text x="818" y="${y}" fill="#9CA3AF" font-size="11.5" text-anchor="end">${escapeXml(lang.pct)}%</text>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="175" viewBox="0 0 840 175" role="img" aria-label="GitHub Stats">
  <defs>
    <clipPath id="lang-bar-clip">
      <rect x="${barX}" y="58" width="${barWidth}" height="6" rx="3" />
    </clipPath>
    <style>
      text { font-family: 'Segoe UI', Ubuntu, -apple-system, BlinkMacSystemFont, sans-serif; }
    </style>
  </defs>

  <!-- Card Background & Border -->
  <rect x="0.5" y="0.5" width="839" height="174" rx="4.5" fill="#0D1117" stroke="#4B1C71" stroke-width="1" />

  <!-- Column Dividers -->
  <line x1="168" y1="28" x2="168" y2="147" stroke="#4B1C71" stroke-width="1" />
  <line x1="336" y1="28" x2="336" y2="147" stroke="#4B1C71" stroke-width="1" />
  <line x1="504" y1="28" x2="504" y2="147" stroke="#4B1C71" stroke-width="1" />
  <line x1="672" y1="28" x2="672" y2="147" stroke="#4B1C71" stroke-width="1" />

  <!-- Column 1: Total Stars -->
  <g text-anchor="middle">
    <text x="84" y="72" fill="#C8A9DF" font-size="28" font-weight="700">${escapeXml(stats.totalStars)}</text>
    <text x="84" y="102" fill="#9B64C4" font-size="14" font-weight="500">Total Stars</text>
    <text x="84" y="127" fill="#9CA3AF" font-size="12">Earned</text>
  </g>

  <!-- Column 2: Total Contributions -->
  <g text-anchor="middle">
    <text x="252" y="72" fill="#C8A9DF" font-size="28" font-weight="700">${escapeXml(stats.totalContributions)}</text>
    <text x="252" y="102" fill="#9B64C4" font-size="14" font-weight="500">Total Contributions</text>
    <text x="252" y="127" fill="#9CA3AF" font-size="12">${escapeXml(stats.contribRange)}</text>
  </g>

  <!-- Column 3: Current Streak -->
  <g>
    <circle cx="420" cy="59" r="28" fill="none" stroke="#F472B6" stroke-width="3.5" stroke-dasharray="158 18" stroke-dashoffset="-79" stroke-linecap="round" />
    <path d="M420 20c-1.8 2.8-5 5.4-5 9.2 0 2.8 2.2 5 5 5s5-2.2 5-5c0-1.6-.7-3.1-1.6-4.3-.3 1.4-1.3 2.3-2.3 2.3 1.1-2.1.6-4.8-1.1-7.2z" fill="#F472B6" />
    <text x="420" y="67" fill="#C8A9DF" font-size="24" font-weight="700" text-anchor="middle">${escapeXml(stats.currentStreak)}</text>
    <text x="420" y="108" fill="#F472B6" font-size="14" font-weight="700" text-anchor="middle">Current Streak</text>
    <text x="420" y="129" fill="#9CA3AF" font-size="12" text-anchor="middle">${escapeXml(stats.currRange)}</text>
  </g>

  <!-- Column 4: Longest Streak -->
  <g text-anchor="middle">
    <text x="588" y="72" fill="#C8A9DF" font-size="28" font-weight="700">${escapeXml(stats.longestStreak)}</text>
    <text x="588" y="102" fill="#9B64C4" font-size="14" font-weight="500">Longest Streak</text>
    <text x="588" y="127" fill="#9CA3AF" font-size="12">${escapeXml(stats.longestRange)}</text>
  </g>

  <!-- Column 5: Top 3 Languages -->
  <g>
    <text x="756" y="42" fill="#9B64C4" font-size="14" font-weight="500" text-anchor="middle">Top Languages</text>
    <g clip-path="url(#lang-bar-clip)">
      ${barSegments}
    </g>${langRows}
  </g>
</svg>
`;
}

async function main() {
  let stats;
  if (TOKEN) {
    stats = await fetchStats();
  } else {
    // Fallback seed values when run locally without a token
    stats = {
      totalStars: 1,
      totalContributions: 987,
      contribRange: 'Sep 15, 2023 - Present',
      currentStreak: 3,
      currRange: 'Dec 9 - Dec 11',
      longestStreak: 30,
      longestRange: 'Oct 25 - Nov 23',
      languages: [
        { name: 'JavaScript', color: '#f1e05a', pct: '47.7' },
        { name: 'TypeScript', color: '#3178c6', pct: '41.4' },
        { name: 'SCSS', color: '#c6538c', pct: '10.9' },
      ],
    };
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, renderSvg(stats), 'utf8');
  console.log(`Updated ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
