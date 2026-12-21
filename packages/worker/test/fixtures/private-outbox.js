// Stands in for a site's .shell/private-outbox.js in the Worker's tests (vitest.config.ts alias).
export default {
  version: 1,
  builtAt: '2026-11-12T09:00:00Z',
  nextScheduledAt: null,
  repo: 'owner/my-site',
  settings: {
    site: {
      title: 'My site',
      url: 'https://example.com',
      language: 'en',
      postalAddress: '',
      contactEmail: '',
    },
    newsletter: {},
    consentNoticeVersion: null,
    modules: [],
  },
  items: [],
};
