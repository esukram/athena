import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { act, fireEvent, render, screen } from '@testing-library/react';

import { createTrpcTestWrapper, deferred } from '../test/trpcTestLink';
import { FlashCard } from './FlashCard';
import { SpeechPlayButton } from './SpeechPlayButton';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const synthesize = vi.fn();
const play = vi.fn<() => Promise<void>>();
let audio: FakeAudio;

class FakeAudio {
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error = null;
  play = play;
  pause = vi.fn();
  constructor(readonly src: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    audio = this;
  }
}

beforeEach(() => {
  synthesize.mockReset().mockReturnValue({ audioData: '', duration: 0 });
  play.mockReset().mockResolvedValue();
  vi.stubGlobal('Audio', FakeAudio);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderButton() {
  const { Wrapper } = createTrpcTestWrapper({
    speech: { isConfigured: () => true, synthesize },
  });
  const card = (text: string, flipped = false) => (
    <FlashCard
      question={text}
      answer="Answer"
      flipped={flipped}
      onFlip={() => {}}
      flipping={false}
      voice={<SpeechPlayButton text={text} language="en" />}
    />
  );
  const { rerender } = render(card('Question 1'), { wrapper: Wrapper });
  return {
    showQuestion: (text: string) => rerender(card(text)),
    flipCard: () => rerender(card('Question 1', true)),
  };
}

const clickButton = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));

describe('SpeechPlayButton', () => {
  it('shows an error when the synthesis fails, and retries on click', async () => {
    synthesize.mockRejectedValueOnce(new Error('quota exceeded'));
    renderButton();

    await clickButton('speech.playQuestion');
    expect(await screen.findByRole('alert')).toHaveTextContent('speech.error');

    await clickButton('speech.error');
    await screen.findByRole('button', { name: 'speech.stopPlayback' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(synthesize).toHaveBeenCalledTimes(2);
  });

  it('shows an error when the browser refuses to play', async () => {
    play.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));
    renderButton();

    await clickButton('speech.playQuestion');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:audio');
  });

  it('shows an error when the audio breaks during playback', async () => {
    renderButton();
    await clickButton('speech.playQuestion');
    await screen.findByRole('button', { name: 'speech.stopPlayback' });

    act(() => audio.onerror?.());

    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('frees the audio and shows no error when the user stops before playback has started', async () => {
    let rejectPlay!: (reason: unknown) => void;
    play.mockReturnValue(new Promise((_, reject) => (rejectPlay = reject)));
    renderButton();
    await clickButton('speech.playQuestion');

    await clickButton('speech.stopPlayback');
    expect(audio.pause).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:audio');
    await act(async () =>
      rejectPlay(new DOMException('interrupted by pause()', 'AbortError')),
    );

    expect(
      screen.getByRole('button', { name: 'speech.playQuestion' }),
    ).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not carry an error over to the next question', async () => {
    synthesize.mockRejectedValue(new Error('quota exceeded'));
    const { showQuestion } = renderButton();
    await clickButton('speech.playQuestion');
    await screen.findByRole('alert');

    showQuestion('Question 2');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'speech.playQuestion' }),
    ).toBeEnabled();
  });

  it('stops the audio when the card is flipped', async () => {
    const { flipCard } = renderButton();
    await clickButton('speech.playQuestion');
    await screen.findByRole('button', { name: 'speech.stopPlayback' });

    flipCard();

    expect(audio.pause).toHaveBeenCalled();
  });

  it('does not start playing when the card is flipped during preparation', async () => {
    const synthesis = deferred<{ audioData: string; duration: number }>();
    synthesize.mockReturnValue(synthesis.promise);
    const { flipCard } = renderButton();
    await clickButton('speech.playQuestion');
    await vi.waitFor(() => expect(synthesize).toHaveBeenCalled());

    flipCard();
    await act(async () => {
      synthesis.resolve({ audioData: '', duration: 0 });
      // Let the response travel through the tRPC link and the mutation.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(play).not.toHaveBeenCalled();
  });
});
