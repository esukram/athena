import { ChevronDown, ChevronUp, Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { type BlockerFunction, matchPath } from 'react-router-dom';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import type { ChapterEdit } from '../hooks/useChapterEditor';
import { useConfirmLeave } from '../hooks/useConfirmLeave';
import { isImeKey } from '../utils/isImeKey';
import { Modal } from './Modal';
import { NewerText } from './NewerText';

/** `keepMine` and `takeNewer` name the choices of `resolveQuestion`. */
const conflictTexts = {
  changed: {
    message: 'editChapterModal.newerText',
    keepMine: 'editChapterModal.keepMine',
    takeNewer: 'editChapterModal.takeNewer',
    blocked: 'editChapterModal.newerQuestion',
  },
  deleted: {
    message: 'editChapterModal.deletedElsewhere',
    keepMine: 'editChapterModal.keepQuestion',
    takeNewer: 'editChapterModal.deleteQuestion',
    blocked: 'editChapterModal.deletedElsewhereQuestion',
  },
  changedButDeletedHere: {
    message: 'editChapterModal.changedButDeleted',
    keepMine: 'editChapterModal.deleteQuestion',
    takeNewer: 'editChapterModal.keepQuestion',
    blocked: 'editChapterModal.changedButDeletedQuestion',
  },
} as const;

const deletedTexts = {
  chapter: 'editChapterModal.chapterDeletedElsewhereBlocked',
  lecture: 'editChapterModal.lectureDeletedElsewhere',
} as const;

interface EditChapterModalProps {
  edit: ChapterEdit;
  /** The Question to start with. Without it, or if it is gone, the first one. */
  initialQuestionId?: string;
  existingAssociations?: string[];
}

/**
 * The editor stays open when only the step in Explorer changes, or the Chapter
 * in Learn, where auto-advance does that while the user is typing.
 */
const isLeavingEditor: BlockerFunction = ({
  currentLocation,
  nextLocation,
}) => {
  if (currentLocation.pathname === nextLocation.pathname) return false;
  const [from, to] = [currentLocation, nextLocation].map(
    ({ pathname }) => matchPath('/learn/:id/:chapterId?', pathname)?.params.id,
  );
  return !from || from !== to;
};

export const EditChapterModal = ({
  edit,
  initialQuestionId,
  existingAssociations = [],
}: EditChapterModalProps) => {
  const { t } = useTranslation();
  const id = useId();
  const {
    draft,
    canSave,
    missingTextKey,
    newer,
    deleted,
    isDirty,
    isSaving,
    isAutoSaving,
    isSlow,
    saveFailed,
    isChangedSinceSave,
    isRestored,
  } = edit;
  // A slow save may never end, so the user can leave or try again.
  const isBlocked = isSaving && !isSlow;
  const isSaveDisabled = isBlocked || !canSave;
  const isAutoSaveBlocking = isAutoSaving && !isSaving && !isSlow;
  const association = draft.tag;
  const questions = draft.questions;
  const onAssociationChange = edit.setTag;
  const { close } = edit;

  // Undoing an edit during its save looks clean, but the save still runs.
  const hasToConfirm = isDirty || isSaving || isAutoSaving;
  // A running save goes on without the editor, but nobody sees it fail.
  const leaveQuestion = isSaving
    ? t('editChapterModal.confirmLeaveWhileSaving')
    : isAutoSaving
      ? t('editChapterModal.confirmLeaveWhileAutoSaving')
      : t('editChapterModal.confirmDiscardChanges');
  useConfirmLeave(
    hasToConfirm,
    leaveQuestion,
    // Some pages stay mounted for another Chapter, and the editor with them.
    { isLeaving: isLeavingEditor, onLeave: close },
  );

  // The editor already starts at the first Question, so that needs no scrolling.
  const [scrollToKey] = useState(
    () => questions.slice(1).find((q) => q.key === initialQuestionId)?.key,
  );
  // Accordion: at most one Question expanded.
  const [expandedKey, setExpandedKey] = useState<string | null>(
    scrollToKey ?? questions[0]?.key ?? null,
  );
  const [previewKeys, setPreviewKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const togglePreview = (key: string) =>
    setPreviewKeys((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const handleAddQuestion = () => {
    const key = edit.addQuestion();
    if (key) setExpandedKey(key);
  };
  const expandButtonsRef = useRef(new Map<string, HTMLButtonElement>());
  // Runs after the layout effect of `Modal`, which opens the dialog.
  useLayoutEffect(() => {
    const button = scrollToKey && expandButtonsRef.current.get(scrollToKey);
    if (!button) return;
    button.scrollIntoView({ block: 'start' });
    // Tab goes on from here. Not a field: that would open a phone's keyboard.
    button.focus({ preventScroll: true });
  }, [scrollToKey]);
  // The focused button disappears with its Question, so move the focus to a
  // neighbour first.
  const focusNeighbour = (index: number) => {
    const neighbour = questions[index + 1] ?? questions[index - 1];
    if (neighbour) expandButtonsRef.current.get(neighbour.key)?.focus();
    else {
      inputRef.current?.focus();
      closeSuggestions();
    }
  };
  const handleDeleteQuestion = (index: number) => {
    focusNeighbour(index);
    edit.deleteQuestion(questions[index].key);
  };

  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [lastUsedAssociation, setLastUsedAssociation] = useState<string | null>(
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const associationRef = useRef<HTMLDivElement>(null);
  const highlightedRef = useRef<HTMLButtonElement>(null);

  // Load last used association from localStorage on mount
  useEffect(() => {
    const saved = localStorage.getItem('lastUsedAssociation');
    if (saved) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLastUsedAssociation(saved);
    }
  }, []);

  // Filter and sort suggestions based on current input
  const filteredSuggestions = existingAssociations
    .filter(
      (a) =>
        a.toLowerCase().includes(association.toLowerCase()) &&
        a !== association,
    )
    .sort((a, b) => {
      // Place last used association at the top
      if (lastUsedAssociation) {
        if (a === lastUsedAssociation) return -1;
        if (b === lastUsedAssociation) return 1;
      }
      return 0;
    });
  const isListVisible = showSuggestions && filteredSuggestions.length > 0;
  // A refetch can move, remove or bring back the highlighted suggestion.
  const highlightedIndex =
    highlighted === null ? -1 : filteredSuggestions.indexOf(highlighted);

  useEffect(() => {
    highlightedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex]);

  const closeSuggestions = useCallback(() => {
    setShowSuggestions(false);
    setHighlighted(null);
  }, []);

  // There is no blur if a refetch removes the focused suggestion.
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!associationRef.current?.contains(event.target as Node)) {
        closeSuggestions();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [closeSuggestions]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredSuggestions.length === 0 || isImeKey(e.nativeEvent)) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setShowSuggestions(true);
      setHighlighted(
        filteredSuggestions[highlightedIndex + 1] ?? filteredSuggestions[0],
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setShowSuggestions(true);
      setHighlighted(
        filteredSuggestions[highlightedIndex - 1] ??
          filteredSuggestions[filteredSuggestions.length - 1],
      );
    } else if (
      e.key === 'Enter' &&
      // With a modifier, Enter saves the typed text.
      !e.ctrlKey &&
      !e.metaKey &&
      highlightedIndex >= 0
    ) {
      e.preventDefault();
      onAssociationChange(filteredSuggestions[highlightedIndex]);
      closeSuggestions();
    } else if (e.key === 'Escape' && isListVisible) {
      // Keeps the global handler from closing the editor as well.
      e.preventDefault();
      closeSuggestions();
    }
  };

  const handleSelectSuggestion = (suggestion: string) => {
    onAssociationChange(suggestion);
    // First, because the focus opens the list.
    inputRef.current?.focus();
    closeSuggestions();
  };

  // The clicked button disappears, so move the focus to what it was about.
  const handleResolveChapter = (keep: 'mine' | 'newer') => {
    if (keep === 'newer') return close();
    edit.keepChapter();
    inputRef.current?.focus();
    closeSuggestions();
  };
  const handleResolveTag = (keep: 'mine' | 'newer') => {
    edit.resolveTag(keep);
    inputRef.current?.focus();
    closeSuggestions();
  };
  const handleResolveQuestion = (index: number, keep: 'mine' | 'newer') => {
    const { key } = questions[index];
    if (edit.resolveQuestion(key, keep)) focusNeighbour(index);
    else expandButtonsRef.current.get(key)?.focus();
  };

  const numberOf = (key: string) =>
    questions.findIndex((q) => q.key === key) + 1;
  const [newerQuestion] = newer.questions;
  const blockedMessage = deleted
    ? t(deletedTexts[deleted])
    : missingTextKey
      ? t('editChapterModal.questionWithoutText', {
          number: numberOf(missingTextKey),
        })
      : newer.tag !== undefined
        ? t('editChapterModal.newerAssociation')
        : newerQuestion
          ? t(conflictTexts[newerQuestion[1].conflict].blocked, {
              number: numberOf(newerQuestion[0]),
            })
          : canSave
            ? null
            : t('editChapterModal.questionNeeded');

  const handleSave = useCallback(() => {
    if (isSaveDisabled) return;
    // Save the association to localStorage for future use
    if (association.trim()) {
      localStorage.setItem('lastUsedAssociation', association.trim());
      setLastUsedAssociation(association.trim());
    }
    void edit.save();
  }, [isSaveDisabled, association, edit]);

  const handleCancel = useCallback(() => {
    // A started save cannot be undone, and its failure must stay visible.
    if (isBlocked || isAutoSaveBlocking) return;
    if (hasToConfirm && !confirm(leaveQuestion)) return;
    close();
  }, [isBlocked, isAutoSaveBlocking, hasToConfirm, leaveQuestion, close]);

  const handleAnswerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeKey(e.nativeEvent)) return;

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      // Deprecated, but the only way to keep the undo history of the browser.
      // It fires an input event, so `onChange` updates the draft.
      document.execCommand('insertText', false, '\n\n');
    }
  };

  // Global keyboard shortcuts. A layout effect, so that no key press reaches an
  // old handler: Escape must work as soon as the message about a slow save shows.
  useLayoutEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if the event was already handled (e.g. by input suggestion selection)
      if (e.defaultPrevented || isImeKey(e)) return;

      if (e.key === 'Escape') {
        if (isListVisible) {
          // The focused suggestion disappears.
          inputRef.current?.focus();
          closeSuggestions();
        } else if (!e.repeat) {
          // Escape held to close the list must not close the editor as well.
          handleCancel();
        }
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        if (!isSaveDisabled) {
          e.preventDefault();
          handleSave();
        }
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    isListVisible,
    closeSuggestions,
    isSaveDisabled,
    handleCancel,
    handleSave,
  ]);

  return (
    <Modal
      aria-labelledby={`${id}-title`}
      // Escape is handled above: it can close the suggestions, or has to ask.
      closedby="none"
      // For browsers that do not know `closedby`.
      onCancel={(e) => e.preventDefault()}
      className="max-w-4xl"
    >
      <div className="p-6 border-b border-border">
        <h3
          id={`${id}-title`}
          className="text-xl font-semibold text-on-surface"
        >
          {t('editChapterModal.editChapter')}
        </h3>
      </div>

      {isRestored && (
        <p
          role="alert"
          className="px-6 py-3 border-b border-border bg-amber-50 text-sm text-amber-700"
        >
          {t('editChapterModal.restored')}
        </p>
      )}

      <div className="p-6 space-y-4 overflow-y-auto flex-1">
        {deleted === 'chapter' && (
          <div className="rounded-lg overflow-hidden">
            <NewerText
              message={t('editChapterModal.chapterDeletedElsewhere')}
              keepMine={t('editChapterModal.keepChapter')}
              takeNewer={t('editChapterModal.discardChapter')}
              onResolve={handleResolveChapter}
            />
          </div>
        )}
        <div
          ref={associationRef}
          className="relative"
          onBlur={(e) => {
            // Another window got the focus. It comes back to this element.
            if (e.target === document.activeElement) return;
            if (!e.currentTarget.contains(e.relatedTarget)) {
              closeSuggestions();
            }
          }}
        >
          <label
            htmlFor={`${id}-association`}
            className="block text-sm font-medium text-on-surface mb-2"
          >
            {t('editChapterModal.association')}
          </label>
          <input
            id={`${id}-association`}
            ref={inputRef}
            type="text"
            value={association}
            onChange={(e) => {
              onAssociationChange(e.target.value);
              setShowSuggestions(true);
              setHighlighted(null);
            }}
            onFocus={(e) => {
              // Empty if the focus comes back from another window.
              if (e.relatedTarget) setShowSuggestions(true);
            }}
            onClick={() => setShowSuggestions(true)}
            onKeyDown={handleKeyDown}
            className="w-full px-4 py-2 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none"
            placeholder={t('editChapterModal.associationPlaceholder')}
          />
          {isListVisible && (
            <div
              // Keeps the focus in the input. Safari does not focus a clicked
              // button, so the blur would close the list before the click.
              onMouseDown={(e) => e.preventDefault()}
              className="absolute z-10 w-full mt-1 bg-surface border border-border rounded-lg shadow-sm max-h-48 overflow-y-auto"
            >
              {filteredSuggestions.map((suggestion, index) => (
                <button
                  key={suggestion}
                  ref={index === highlightedIndex ? highlightedRef : undefined}
                  type="button"
                  onClick={() => handleSelectSuggestion(suggestion)}
                  className={`w-full px-4 py-2 text-left hover:bg-primary-50 transition-colors ${
                    index === highlightedIndex ? 'bg-primary-100' : ''
                  }`}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </div>
        {newer.tag !== undefined && (
          <div className="rounded-lg overflow-hidden">
            <NewerText
              message={t('editChapterModal.newerText')}
              keepMine={t('editChapterModal.keepMine')}
              takeNewer={t('editChapterModal.takeNewer')}
              onResolve={handleResolveTag}
            >
              {newer.tag || t('editChapterModal.noContentYet')}
            </NewerText>
          </div>
        )}

        {/* Questions Section */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-medium text-on-surface">
              {t('editChapterModal.questions')}
            </h4>
            <button
              type="button"
              onClick={handleAddQuestion}
              className="flex items-center gap-1 px-3 py-1.5 text-sm text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
            >
              <Plus size={16} />
              {t('editChapterModal.addQuestion')}
            </button>
          </div>

          <div className="space-y-3">
            {questions.map((eq, index) => {
              const isExpanded = eq.key === expandedKey;
              const showPreview = previewKeys.has(eq.key);
              const questionId = `${id}-question-${eq.key}`;
              const answerId = `${id}-answer-${eq.key}`;
              const newerText = newer.questions.get(eq.key);
              return (
                <div
                  key={eq.key}
                  className="border border-border rounded-lg overflow-hidden"
                >
                  {/* Accordion Header */}
                  <div className="relative flex items-center gap-2 p-4 bg-bg-tint hover:bg-surface-2 transition-colors">
                    {/* after: makes the whole header, chevron included, expand on click */}
                    <button
                      ref={(button) => {
                        if (!button) return;
                        const buttons = expandButtonsRef.current;
                        buttons.set(eq.key, button);
                        return () => {
                          buttons.delete(eq.key);
                        };
                      }}
                      type="button"
                      onClick={() => setExpandedKey(isExpanded ? null : eq.key)}
                      // Enter held on a delete button repeats here, on the
                      // neighbour that got the focus.
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && e.repeat) e.preventDefault();
                      }}
                      aria-expanded={isExpanded}
                      className="flex items-center gap-3 flex-1 min-w-0 scroll-mt-4 text-left after:absolute after:inset-0"
                    >
                      <span className="shrink-0 w-6 h-6 flex items-center justify-center bg-primary-100 text-primary-700 font-semibold rounded-full text-xs">
                        {index + 1}
                      </span>
                      <span className="text-on-surface font-medium truncate">
                        {eq.question || t('editChapterModal.newQuestion')}
                      </span>
                    </button>
                    {questions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteQuestion(index)}
                        // The running save would not delete it any more.
                        disabled={isBlocked}
                        className="relative grid size-11 place-items-center -my-2.5 text-red-500 hover:bg-red-50 disabled:opacity-50 rounded transition-colors"
                        title={t('editChapterModal.deleteQuestion')}
                        aria-label={t('editChapterModal.deleteQuestionNumber', {
                          number: index + 1,
                        })}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                    {isExpanded ? (
                      <ChevronUp size={20} className="text-ink-faint" />
                    ) : (
                      <ChevronDown size={20} className="text-ink-faint" />
                    )}
                  </div>

                  {newerText && (
                    <NewerText
                      message={t(conflictTexts[newerText.conflict].message)}
                      keepMine={t(conflictTexts[newerText.conflict].keepMine)}
                      takeNewer={t(conflictTexts[newerText.conflict].takeNewer)}
                      onResolve={(keep) => handleResolveQuestion(index, keep)}
                    >
                      {newerText.conflict !== 'deleted' && (
                        <>
                          <p className="font-medium">{newerText.question}</p>
                          <p>
                            {newerText.answer ||
                              t('editChapterModal.noContentYet')}
                          </p>
                        </>
                      )}
                    </NewerText>
                  )}

                  {/* Accordion Content */}
                  {isExpanded && (
                    <div className="p-4 space-y-4 border-t border-border">
                      <div>
                        <label
                          htmlFor={questionId}
                          className="block text-sm font-medium text-on-surface mb-2"
                        >
                          {t('editChapterModal.question')}
                        </label>
                        <input
                          id={questionId}
                          type="text"
                          value={eq.question}
                          onChange={(e) =>
                            edit.updateQuestion(eq.key, {
                              question: e.target.value,
                            })
                          }
                          className="w-full px-4 py-2 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none"
                          placeholder={t(
                            'editChapterModal.questionPlaceholder',
                          )}
                        />
                      </div>

                      <div className="relative">
                        <label
                          // The preview has no field to point to.
                          htmlFor={showPreview ? undefined : answerId}
                          className="block text-sm font-medium text-on-surface mb-2"
                        >
                          {t('editChapterModal.answerMarkdown')}
                        </label>

                        {showPreview ? (
                          <div className="w-full min-h-[200px] px-4 py-3 rounded-lg border border-border bg-surface prose prose-sm dark:prose-invert max-w-none overflow-y-auto">
                            {eq.answer ? (
                              <ReactMarkdown>{eq.answer}</ReactMarkdown>
                            ) : (
                              <p className="text-ink-faint italic">
                                {t('editChapterModal.noContentYet')}
                              </p>
                            )}
                          </div>
                        ) : (
                          <textarea
                            id={answerId}
                            value={eq.answer}
                            onChange={(e) =>
                              edit.updateQuestion(eq.key, {
                                answer: e.target.value,
                              })
                            }
                            onKeyDown={handleAnswerKeyDown}
                            rows={8}
                            className="w-full px-4 py-3 rounded-lg bg-surface border border-border focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none font-mono text-sm resize-none"
                            placeholder={t(
                              'editChapterModal.answerPlaceholder',
                            )}
                          />
                        )}
                        {/* Last, so that Tab goes from the question to the answer. */}
                        <button
                          type="button"
                          onClick={() => togglePreview(eq.key)}
                          className="absolute top-0 right-0 text-sm text-primary-600 hover:text-primary-700"
                        >
                          {showPreview
                            ? t('common.edit')
                            : t('editChapterModal.preview')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="p-6 border-t border-border flex flex-wrap items-center gap-3 justify-end">
        {/* Always mounted, or screen readers can miss its first message.
              Polite, because a text is also cleared to retype it. */}
        <p
          aria-live="polite"
          className={`mr-auto text-sm empty:absolute ${blockedMessage ? 'text-error' : 'text-on-surface'}`}
        >
          {blockedMessage ??
            (isChangedSinceSave && t('editChapterModal.changedSinceSave'))}
        </p>
        {/* Mounted again after each failure, so that it is announced again. */}
        {saveFailed && !isAutoSaving && (
          <p role="alert" className="mr-auto text-sm text-error">
            {t('editChapterModal.saveFailed')}
          </p>
        )}
        {isSlow && (
          <p
            role="alert"
            className="mr-auto flex items-center gap-2 text-sm text-on-surface"
          >
            <Loader2 size={16} className="shrink-0 animate-spin" />
            {t('editChapterModal.saveSlow')}
          </p>
        )}
        <p
          aria-live="polite"
          className="flex items-center gap-2 text-sm empty:absolute"
        >
          {isAutoSaveBlocking && (
            <>
              <Loader2 size={16} className="animate-spin" />
              {/* On a phone, the text would push a button into a new row. */}
              <span className="max-sm:sr-only">{t('common.saving')}</span>
            </>
          )}
        </p>
        <button
          onClick={handleCancel}
          // Not `disabled`: that would drop the focus, also after a failed save.
          aria-disabled={isBlocked || isAutoSaveBlocking}
          title={`${t('common.cancel')} (Esc)`}
          className="min-w-[7rem] px-4 py-2 rounded-lg bg-surface border border-border text-on-surface hover:bg-bg-tint aria-disabled:opacity-50 transition-colors"
        >
          {t('common.cancel')}
        </button>
        <button
          onClick={handleSave}
          // Like Cancel: Enter must work again after a failed save.
          aria-disabled={isSaveDisabled}
          title={`${t('common.save')} (Ctrl+Enter)`}
          className="min-w-[7rem] px-4 py-2 inline-flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed text-on-primary font-medium rounded-lg transition-colors"
        >
          {isBlocked && <Loader2 size={16} className="animate-spin" />}
          {isBlocked
            ? t('common.saving')
            : isSlow
              ? t('common.retry')
              : t('common.save')}
        </button>
      </div>
    </Modal>
  );
};
