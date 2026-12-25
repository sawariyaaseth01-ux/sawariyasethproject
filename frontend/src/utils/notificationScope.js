/**
 * Which notifications a client has actually seen, and how many are still
 * waiting on each tab.
 *
 * Pending, Unsettled and Completed each hold two columns -- the client's buy
 * orders and their sell orders -- and only the chosen sub-tab is on screen.
 * Arriving at the section used to mark every notification for it as read,
 * both columns at once. So an admin's reply about a sell order was marked
 * seen while the client was looking at their buys: the bell went down, and
 * nothing anywhere pointed at the order that had moved. Only what is on
 * screen counts as seen.
 *
 * Kept here, apart from the portal, so the rule can be checked on its own.
 */

// The sections that are split into two columns.
export const TX_VIEWS = new Set(['pending', 'unsettled', 'settled']);

export const TX_SIDE_BOTH = ['buy', 'sell'];

// Which side each sub-tab puts on screen. The labels read from the desk's
// side of the trade, which is why they look inverted: "Client Purchase" is
// the client buying, and so shows buy orders.
export const TX_SIDES_BY_SUB_TAB = {
  sale: ['buy'],
  purchase: ['sell'],
  all: TX_SIDE_BOTH,
};

export function visibleSidesFor(txSubTab) {
  return TX_SIDES_BY_SUB_TAB[txSubTab] || TX_SIDE_BOTH;
}

/**
 * Whether a notification belongs to one of the columns on screen.
 *
 * The server defaults an unset category to "order", which is neither side. If
 * such a row were held back until its own column was shown it would wait for
 * a column that never comes, and the badge would stay up for good. Anything
 * that is not plainly one side or the other is treated as belonging to both,
 * so it clears on whichever is looked at first. Clearing something early is
 * recoverable -- it is still in the Notifications list under Viewed -- and a
 * badge that can never be put out is not.
 */
function belongsToVisibleColumn(category, sides) {
  if (!TX_SIDE_BOTH.includes(category)) return true;
  return sides.includes(category);
}

/**
 * The ids to mark as read for a client sitting on `activeView`.
 *
 * Outside the split sections the whole view counts, as it always did. Inside
 * one, only the column on screen.
 */
export function seenNotificationIds(notifications, activeView, txSubTab) {
  const sides = visibleSidesFor(txSubTab);
  return (notifications || [])
    .filter(
      (n) =>
        n.unread &&
        n.targetView === activeView &&
        (!TX_VIEWS.has(activeView) || belongsToVisibleColumn(n.category, sides))
    )
    .map((n) => n.id);
}

/**
 * How many unread updates a section holds, or one side of it.
 *
 * This is a different question from the count already on each section button,
 * which is how many orders are in it. That count was the only thing on
 * screen, so an admin's reply changed nothing the client could see.
 */
export function unreadTxCountFor(notifications, view, side = null) {
  return (notifications || []).filter(
    (n) => n.unread && n.targetView === view && (side === null || n.category === side)
  ).length;
}
