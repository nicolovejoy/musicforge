// Reader-facing strings for the Groove Sync follower (#683). The repo has no
// copy module, so they live here, beside the follower's logic, not inline in
// GrooveSyncFollower.tsx. The line under `notHeld` that says where a chart
// comes from is the setlist row's wording: `followerMissingLine`
// (missingChartLogic.ts), text in content/missingChart.json.

export const FOLLOWER_COPY = {
  notHeld: "You don't have this chart",
  differs: "Your copy differs from the leader's",
  checking: 'Checking your library…',
  following: (leaderName: string) => `Following ${leaderName}`,
  // #55: ending a session for everyone.
  endForEveryone: 'End for everyone',
  endConfirmTitle: 'End this session for everyone?',
  endConfirmBody: 'This ends the session for everyone in it, including the leader. Everyone in it now:',
  endConfirmCancel: 'Cancel',
  endConfirmLeaderMark: '(leader)',
  endedLeaderOffline: 'Session ended: leader offline',
} as const;

// The leader's side (#1073): shown once when a reload takes leading back up.
export const LEADER_COPY = {
  resumed: 'You are leading again',
} as const;
