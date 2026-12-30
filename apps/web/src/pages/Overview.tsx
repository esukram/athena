import { GripVertical } from 'lucide-react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { useRef, useState } from 'react';

import type { LectureListItem } from '@athena/api';

import { ErrorState } from '../components/ErrorState';
import { LectureCard } from '../components/LectureCard';
import { LoadingState } from '../components/LoadingState';
import { PageLayout } from '../components/PageLayout';
import { Toast } from '../components/Toast';
import { trpc } from '../utils/trpc';

export const Overview = () => {
  const { t } = useTranslation();
  const lecturesQuery = trpc.lectures.getLectures.useQuery();

  // ponytail: native HTML5 drag events only — no touch support (a drag on a
  // touch device is a scroll). Add a pointer-event fallback if that matters.
  // `order` is the optimistic overlay held while a reorder is in flight.
  const [order, setOrder] = useState<string[] | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragIdRef = useRef<string | null>(null);
  const droppedRef = useRef(false);
  const [showErrorToast, setShowErrorToast] = useState(false);
  const [showDeleteErrorToast, setShowDeleteErrorToast] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [announcement, setAnnouncement] = useState('');

  const utils = trpc.useUtils();
  const reorderLecture = trpc.lectures.reorderLecture.useMutation({
    onMutate: () => setShowErrorToast(false),
    onError: () => setShowErrorToast(true),
    // Also if the reload fails, the list shows what is saved.
    onSuccess: (_, { lectureId, newOrder }) =>
      utils.lectures.getLectures.setData(undefined, (old) => {
        const moved = old?.find(({ id }) => id === lectureId);
        if (!old || !moved) return old;
        const others = old.filter((lecture) => lecture !== moved);
        others.splice(newOrder, 0, moved);
        return others;
      }),
    onSettled: async () => {
      await utils.lectures.getLectures.invalidate();
      setOrder(null);
    },
  });

  // The card of a deleted Lecture disappears, and the focus with it.
  const moveFocusOutOfCard = (lectureId: string) => {
    const card =
      document.activeElement?.closest<HTMLElement>('[data-lecture-id]');
    if (card?.dataset.lectureId !== lectureId) return;
    const neighbor = card.nextElementSibling ?? card.previousElementSibling;
    const target =
      neighbor?.querySelector<HTMLElement>('button[draggable]') ??
      headingRef.current;
    target?.focus();
  };

  const deleteLecture = trpc.lectures.deleteLecture.useMutation({
    onMutate: () => setShowDeleteErrorToast(false),
    onError: () => setShowDeleteErrorToast(true),
    onSuccess: (_, { id }) => {
      moveFocusOutOfCard(id);
      // Also if the reload fails, the deleted Lecture is gone.
      utils.lectures.getLectures.setData(undefined, (old) =>
        old?.filter((lecture) => lecture.id !== id),
      );
      utils.lectures.getLectures.invalidate();
    },
  });

  const handleDelete = ({ id, title }: LectureListItem) => {
    if (deleteLecture.isPending) return;
    if (confirm(t('lectureCard.confirmDelete', { title }))) {
      deleteLecture.mutate({ id });
    }
  };

  // Pending, not only loading: a request that waits offline has no answer yet.
  if (lecturesQuery.isPending) {
    return <LoadingState />;
  }

  // A failed refetch keeps what is on the page.
  if (lecturesQuery.isLoadingError) {
    return (
      <ErrorState
        message={t('overview.errorLoading')}
        actionLabel={t('common.retry')}
        onAction={() => void lecturesQuery.refetch()}
      />
    );
  }

  const lectures = lecturesQuery.data;
  // Ids the overlay doesn't know about (a refetch added one mid-drag) keep
  // their server position instead of collapsing to the front on indexOf -1.
  const rank = new Map(order?.map((id, i) => [id, i]));
  const sorted = order
    ? [...lectures].sort(
        (a, b) =>
          (rank.get(a.id) ?? lectures.indexOf(a)) -
          (rank.get(b.id) ?? lectures.indexOf(b)),
      )
    : lectures;

  // ponytail: View Transitions where supported, instant elsewhere (Firefox).
  const commitOrder = (update: () => void) => {
    if (document.startViewTransition) {
      // The transition must capture the DOM after React commits, so the update has to be synchronous.
      // eslint-disable-next-line @eslint-react/dom-no-flush-sync
      document.startViewTransition(() => flushSync(update));
    } else {
      update();
    }
  };

  const moveBy = (id: string, delta: -1 | 1) => {
    if (reorderLecture.isPending) return;
    const ids = sorted.map((l) => l.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    commitOrder(() => setOrder(ids));
    reorderLecture.mutate({ lectureId: id, newOrder: j });
    setAnnouncement(
      t('overview.movedTo', { position: j + 1, total: ids.length }),
    );
  };

  const handleGripKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveBy(id, -1);
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveBy(id, 1);
    }
  };

  const handleDragOver = (overId: string) => {
    const from = dragIdRef.current;
    if (!from || from === overId) return;
    const cur = sorted.map((l) => l.id);
    const ids = [...cur];
    ids.splice(ids.indexOf(overId), 0, ...ids.splice(ids.indexOf(from), 1));
    if (ids.join() === cur.join()) return;
    commitOrder(() => setOrder(ids));
  };

  // Only a real drop commits. dragend also fires on cancel (Esc, drop outside
  // the grid) — that path must throw the optimistic order away.
  const handleDrop = () => {
    droppedRef.current = true;
    const from = dragIdRef.current;
    if (!from || !order) return;
    const newOrder = sorted.findIndex((l) => l.id === from);
    const serverOrder = lectures.findIndex((l) => l.id === from);
    if (newOrder === serverOrder || newOrder === -1) {
      commitOrder(() => setOrder(null));
      return;
    }
    reorderLecture.mutate({ lectureId: from, newOrder });
  };

  return (
    <PageLayout>
      <div className="mb-9">
        <p className="mb-3 text-xs font-bold tracking-[0.14em] text-accent-soft-ink uppercase">
          {t('overview.eyebrow')}
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-4xl text-on-background outline-none md:text-5xl"
        >
          {t('overview.availableLectures')}
        </h1>
        <p className="mt-3 max-w-[56ch] text-lg text-ink-soft">
          {t('overview.exploreCollection')}
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {sorted.map((lecture) => (
          <div
            key={lecture.id}
            data-lecture-id={lecture.id}
            style={{ viewTransitionName: `lecture-${lecture.id}` }}
            onDragEnd={() => {
              dragIdRef.current = null;
              setDraggingId(null);
              if (!droppedRef.current) commitOrder(() => setOrder(null));
            }}
            onDragOver={(e) => {
              e.preventDefault();
              handleDragOver(lecture.id);
            }}
            onDrop={(e) => {
              e.preventDefault();
              handleDrop();
            }}
            className={`relative transition-opacity ${
              draggingId === lecture.id ? 'opacity-40' : ''
            }`}
          >
            <button
              type="button"
              draggable
              aria-label={t('overview.dragHandle', { title: lecture.title })}
              onDragStart={(e) => {
                if (reorderLecture.isPending) {
                  e.preventDefault();
                  return;
                }
                dragIdRef.current = lecture.id;
                droppedRef.current = false;
                setDraggingId(lecture.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onKeyDown={(e) => handleGripKeyDown(e, lecture.id)}
              className="absolute top-2 left-2 z-10 cursor-grab p-1 text-ink-soft"
            >
              <GripVertical size={16} />
            </button>
            <LectureCard
              lecture={lecture}
              onDelete={() => handleDelete(lecture)}
              isDeleteDisabled={deleteLecture.isPending}
            />
          </div>
        ))}
      </div>

      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <Toast
        message={t('overview.reorderFailed')}
        variant="error"
        visible={showErrorToast}
        onDismiss={() => setShowErrorToast(false)}
      />
      <Toast
        message={t('overview.deleteFailed')}
        variant="error"
        visible={showDeleteErrorToast}
        onDismiss={() => setShowDeleteErrorToast(false)}
      />
    </PageLayout>
  );
};
