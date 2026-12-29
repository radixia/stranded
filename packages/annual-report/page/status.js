window.STATUS = {
  updated: 'First version, 29 December 2026. Work continues.',
  needs: [
    { title: 'Your current disclosure product', ask: 'What does it do today, and who may answer questions about it?', why: 'The brief says to build only what is missing. I searched your Notion, Google Drive and SharePoint for it and found nothing.' },
    { title: 'An accountant for the blind test', ask: 'Name someone who knows IFRS and ESEF and can give a few hours a week.', why: 'The final check needs a person to judge each difference without knowing which side is ours. I cannot stand in for that.' },
    { title: 'A lawyer’s view', ask: 'May we collect reports from national storage sites, and may we tell a company about an error it has not published?', why: 'An unpublished error in a listed company’s accounts may be market-sensitive. Until you answer, I collect only small samples and send nothing.' },
    { title: 'Access to eMarketStorage', ask: 'Can you arrange a data agreement or an export?', why: 'Its site excludes automated readers, Claude by name, and asks for a login. I stopped using it as soon as I saw that.' },
    { title: 'IFRS Foundation permission', ask: 'Who will ask for the licence to use IFRS taxonomy labels in a product?', why: 'This private page uses them. A product sold to customers needs permission.' },
    { title: 'Where the code lives', ask: 'Shall I move it to a new private repository?', why: 'It is on a branch of Stranded that must never be merged, because Stranded is due to become open source.' },
    { title: 'The pass marks', ask: 'Do you confirm 95% of tags, 99.5% of signs, scales and totals, and 95% of findings accepted?', why: 'The brief marks these as assumptions.' }
  ],
  scores: [
    { name: 'ESMA’s official test suite', value: '89 of 215', pct: 41, goal: 100, note: 'A starting point only: nearly all are valid samples, which pass easily. The rules that catch the invalid ones are being written.' },
    { name: 'Agreement with Arelle, the second checker', value: 'Not measured yet', note: 'The comparison is being built.' },
    { name: 'Tags rebuilt from a stripped report', value: 'Not measured yet', note: 'Goal: 95% of tags and 99.5% of signs, scales and totals, on 300 sealed reports.' },
    { name: 'Findings an accountant accepts', value: 'Waiting for an accountant', note: 'Goal: 95% of 200 drawn at random.' },
    { name: 'IFRS 18 forecasts sealed', value: '0', note: 'To be compared with what companies publish during 2027.' }
  ],
  works: ['Opens a filed report package and reads every tag, in about a second', 'Rebuilds the statements in the company’s own order; each number opens its place on the page', 'Finds figures that contradict each other, and names the tag whose sign is wrong', 'Companies for the sealed test are separated by a fixed rule before anything is downloaded'],
  gaps: ['Most ESEF rules', 'Checking text against numbers', 'Tagging, the IFRS 18 view and drafting: in progress, not on this page yet']
};
