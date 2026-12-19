// Match a whole personal question. Never discard a requested period, name or action.
export function weekQuestion(input) {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[?.]$/, '').replace('’', "'");
  if (/^(?:(?:what is|what's|show|show me) )?(?:my )?(?:latest |last approved )?(?:actual )?utili[sz]ation$/.test(text)) return 'actual';
  if (/^(?:(?:what is|what's|show|show me) )?(?:my )?(?:plan|planned load|planned utili[sz]ation)(?: today)?$/.test(text)) return 'plan';
  if (/^(?:(?:what is|what's) pending(?: for me)?|what do i need to do|my actions|corrections|my week)$/.test(text)) return 'actions';
  return null;
}
