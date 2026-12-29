import { AlertCircle, AudioLines, Loader2, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useCallback, useEffect, useRef, useState } from 'react';

import { audioUrlFromBase64 } from '../utils/audioFromBase64';
import { ignoreHeldEnter } from '../utils/ignoreHeldEnter';
import { trpc } from '../utils/trpc';

interface SpeechPlayButtonProps {
  text: string;
  language: 'de' | 'en';
  className?: string;
  /** Accessible label while idle; defaults to reading a question aloud. */
  playLabel?: string;
}

type PlaybackState = 'idle' | 'loading' | 'playing' | 'error';

/** Stops the audio for good and frees the data behind its object URL. */
const discardAudio = (audio: HTMLAudioElement | null) => {
  if (!audio) return;
  audio.pause();
  URL.revokeObjectURL(audio.src);
};

export const SpeechPlayButton = ({
  text,
  language,
  className = '',
  playLabel,
}: SpeechPlayButtonProps) => {
  const { t } = useTranslation();
  const [playbackState, setPlaybackState] = useState<PlaybackState>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mountedRef = useRef(false);

  // Flipping the card or leaving the page removes the only stop button, so the
  // audio must not outlive it.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardAudio(audioRef.current);
    };
  }, []);

  const synthesizeMutation = trpc.speech.synthesize.useMutation();
  const isConfiguredQuery = trpc.speech.isConfigured.useQuery();

  const handlePlay = useCallback(async () => {
    if (playbackState === 'loading') return;
    if (playbackState === 'playing') {
      discardAudio(audioRef.current);
      setPlaybackState('idle');
      return;
    }

    const fail = (error: unknown) => {
      console.error('Reading the question aloud failed:', error);
      setPlaybackState('error');
    };

    setPlaybackState('loading');

    try {
      const result = await synthesizeMutation.mutateAsync({ text, language });
      if (!mountedRef.current) return;

      // Create audio from base64 data
      const audioUrl = audioUrlFromBase64(result.audioData);

      const audio = new Audio(audioUrl);
      audioRef.current = audio;

      audio.onended = () => {
        setPlaybackState('idle');
        URL.revokeObjectURL(audioUrl);
      };

      audio.onerror = () => {
        fail(audio.error);
        URL.revokeObjectURL(audioUrl);
      };

      setPlaybackState('playing');
      await audio.play();
    } catch (error) {
      // Stopping while `play()` is still pending rejects it with an AbortError.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      discardAudio(audioRef.current);
      fail(error);
    }
  }, [playbackState, synthesizeMutation, text, language]);

  // Don't render if speech is not configured
  if (!isConfiguredQuery.data) {
    return null;
  }

  const isError = playbackState === 'error';

  const getIcon = () => {
    if (isError) return <AlertCircle size={18} />;
    switch (playbackState) {
      case 'loading':
        return <Loader2 size={18} className="animate-spin" />;
      case 'playing':
        return <Square size={18} />;
      default:
        return <AudioLines size={18} />;
    }
  };

  const getAriaLabel = () => {
    if (isError) return t('speech.error');
    switch (playbackState) {
      case 'loading':
        return t('speech.loading');
      case 'playing':
        return t('speech.stopPlayback');
      default:
        return playLabel ?? t('speech.playQuestion');
    }
  };

  const stateClasses = isError
    ? 'text-error'
    : playbackState === 'playing'
      ? 'text-primary-600 bg-primary-100'
      : 'text-on-surface-variant';

  return (
    <span className="inline-flex items-center">
      <button
        onClick={(e) => {
          e.stopPropagation();
          handlePlay();
        }}
        onKeyDown={ignoreHeldEnter}
        // Not `disabled`: the button would lose the focus.
        aria-disabled={playbackState === 'loading'}
        className={`p-2 rounded-full transition-all hover:scale-110 hover:bg-primary-50 
          ${stateClasses}
          ${playbackState === 'loading' ? 'opacity-50 cursor-wait' : ''}
          ${className}`}
        aria-label={getAriaLabel()}
        title={getAriaLabel()}
      >
        {getIcon()}
      </button>
      {isError && (
        // Phones have no room for the text next to the card's other labels.
        <span
          role="alert"
          className="sr-only sm:not-sr-only text-sm font-medium text-error"
        >
          {t('speech.error')}
        </span>
      )}
    </span>
  );
};
