# Changelog

All notable changes to Athena are in this file. The newest entry is at the top.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). The versions follow [Semantic Versioning](https://semver.org/).

Versions before 1.0.0 are not described here. See the [tags](https://github.com/esukram/athena/tags) for them.

## [Unreleased]

## [1.1.2] - 2026-12-31

The Docker image comes without npm, whose dependencies had reported vulnerabilities.

### Removed

- The Docker image no longer contains npm and `npx`. Athena does not use them, and image scanners reported vulnerabilities in the dependencies of npm.

## [1.1.1] - 2026-12-31

Two fixes, for rejected pictures in Explorer and for stuck cards in the training.

### Fixed

- Explorer: another try for a picture that OpenAI's safety filter rejected now asks for a different view of the topic. Before, it asked for almost the same picture, which was often rejected again.
- Training: with reduced motion, a card no longer gets stuck now and then after it was flipped.

## [1.1.0] - 2026-12-30

Reviewing drafts and pictures in Explorer is easier to follow, and editing leads back to where you were.

### Added

- Explorer: the learning path marks the chapters in which a text or picture waits for review.
- Explorer: "Edit Chapter" opens the editor at the question on the page.
- Explorer: the open question is part of the URL, so it can be linked.

### Changed

- Explorer: pictures are requested with OpenAI's less strict safety filter, so that fewer medical pictures are rejected. If one is still rejected, the server log says at which stage and for which categories.

### Fixed

- Explorer: the review stays in a chapter until all its pictures are reviewed, too.
- Explorer: the lesson editor and the review lead back to the question where they were opened.
- Explorer: the review button and the review line say that they count chapters, and the top of the edit page leads to the waiting pictures.

## [1.0.0] - 2026-12-30

Flagged questions get their own review, and each question can have its own picture in Explorer.

### Added

- Training: a review collects all flagged questions of a lecture. A training session starts with it, and offers it again at the end. In the review, "Mastered" removes the flag of a question.
- Training: a message shows when the training is finished.
- Explorer: each question can have its own picture beside the answer. "Create missing pictures" makes them for a whole chapter, after the author has confirmed the maximum cost.
- Server: `EXPLORER_PICTURES_PER_DAY` sets the daily limit for pictures.

### Changed

- Training: chapters with flagged questions keep their place in the list instead of moving to the top.
- Explorer: an answer keeps its fact list if a list follows a fact.

### Fixed

- Chapter editor: unsaved changes are no longer lost without a question, for example on cancel, on leaving the page, after a failed save, or if another tab changed or deleted the same chapter.
- Training: chapters without questions are skipped, and a double click counts as one step.
- Keyboard: Space, Escape, Enter and the arrow keys act on what is on the page, and the focus stays in place after an action.
- Failed loads, saves and deletes are reported instead of passing unnoticed.
- Phones and accessibility: the header search, the chapter lists and long words fit on narrow screens, and Android screen readers get the text of the cards.
- Explorer: the labels of a picture that compares two things name the right one.
- API: `chapters.updateChapter` no longer changes the position of a chapter, which could create duplicate positions or gaps. It ignores `order` and requires `association`. Use `chapters.reorderChapter` to change the position.

[Unreleased]: https://github.com/esukram/athena/compare/v1.1.2...HEAD
[1.1.2]: https://github.com/esukram/athena/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/esukram/athena/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/esukram/athena/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/esukram/athena/compare/v0.22.0...v1.0.0
