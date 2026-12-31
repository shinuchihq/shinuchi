// https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API
const visible = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !(target instanceof HTMLElement)) continue;
    visible.unobserve(target);
    void import('./explorer.js').then(({ activate }) => {
      activate(target);
    });
  }
});
customElements.define(
  'shell-explorer',
  class extends HTMLElement {
    connectedCallback() {
      visible.observe(this);
    }
    disconnectedCallback() {
      visible.unobserve(this);
    }
  },
);
