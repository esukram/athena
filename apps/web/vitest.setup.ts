/// <reference types="@testing-library/jest-dom" />
import '@testing-library/jest-dom/vitest';

// jsdom has no modal dialogs. Focus and Escape are tested in the browser.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
