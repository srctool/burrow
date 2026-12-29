// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * One video or sound file (FR-19). `burrow.play` says how it reaches the element: as the file
 * itself, or converted by FFmpeg into a stream. Only one conversion runs at a time, so only one
 * player at a time may be on screen; the others are `idle`.
 */
import { css, html, LitElement, nothing, type PropertyValues } from "lit";

import { type Host, message } from "../host.js";
import { type Item, previewKind } from "../model.js";
import "../thumb.js";
import { webviewCaps } from "./caps.js";
import { MsePlayer, webviewPlatform } from "./mseplayer.js";
import { applyPlayback, canFloat, FRESH, type Playback, speedsWith } from "./playback.js";
import { steppedDown } from "./quality.js";
import type { ReadResult } from "./streampull.js";
import {
  audioOf,
  changeFor,
  parseVtt,
  subtitleOf,
  type TrackChoice,
  trackLabel,
} from "./tracks.js";
import type { PlayResult, PlayState } from "./types.js";

const STATE_TOPIC = "srctool.burrow.play.state";

export class BurrowPlayer extends LitElement {
  static override properties = {
    item: { attribute: false },
    idle: { type: Boolean },
    played: { state: true },
    url: { state: true },
    failed: { state: true },
    playback: { state: true },
  };

  declare item: Item;
  declare host: Host;
  /** Another player is on screen for this file. */
  declare idle: boolean;
  declare private played: PlayResult | undefined;
  declare private url: string | undefined;
  declare private failed: { why: string; missing: boolean } | undefined;
  declare private playback: Playback;

  #turn = 0;
  #choice: TrackChoice = {};
  #mse: MsePlayer | undefined;
  #heard: (() => void) | undefined;
  #last: PlayState | undefined;
  #floating = false;
  /** Where to go on once the new stream is there. */
  #resumeAt = 0;

  constructor() {
    super();
    this.playback = FRESH;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#float(false);
    this.#stop();
  }

  protected override updated(changed: PropertyValues): void {
    const before = changed.get("item") as Item | undefined;
    const other =
      changed.has("item") &&
      (before?.uri !== this.item.uri || before.modified !== this.item.modified);
    if (other) {
      this.#choice = {};
      this.#set(FRESH);
    }
    if (other || changed.has("idle")) void this.#start();
  }

  #stop(): void {
    this.#turn += 1;
    this.#mse?.stop();
    this.#mse = undefined;
    this.#heard?.();
    this.#heard = undefined;
    this.#last = undefined;
    const played = this.played;
    this.played = undefined;
    this.url = undefined;
    if (played && played.plan !== "direct") {
      this.host.call("burrow.play.stop", { playId: played.playId }).catch(() => {});
    }
  }

  async #start(at = 0): Promise<void> {
    this.#stop();
    this.failed = undefined;
    this.#resumeAt = at;
    if (this.idle) return;
    const turn = this.#turn;
    const caps = webviewCaps();
    const subtitle = this.#choice.subtitle;
    try {
      const played = await this.host.call<PlayResult>("burrow.play", {
        uri: this.item.uri,
        caps,
        ...(this.#choice.audio === undefined ? {} : { audioTrack: this.#choice.audio }),
        ...(typeof subtitle === "number" ? { subtitle } : {}),
      });
      // Gone or replaced while FFmpeg was starting: the next play has already stopped it.
      if (turn !== this.#turn) return;
      this.played = played;
      if (played.plan === "direct") {
        const url = await this.host.streamUrl(this.item.uri);
        if (turn !== this.#turn) return;
        if (url) this.url = url;
        else this.#fail("Croft gave no address for the file.");
        return;
      }
      await this.updateComplete;
      this.#stream(played);
    } catch (error) {
      if (turn !== this.#turn) return;
      const code = (error as { data?: { code?: string } } | null)?.data?.code;
      this.#fail(message(error), code === "burrow-ffmpeg-missing");
    }
  }

  #stream(played: PlayResult): void {
    const video = this.renderRoot.querySelector("video");
    if (!video || !played.streamId) return;
    this.#mse = new MsePlayer(
      video,
      { ...played, streamId: played.streamId },
      {
        read: (streamId, maxBytes) =>
          this.host.request<ReadResult>("streams.read", { streamId, maxBytes }),
        seek: async (playId, at) =>
          (await this.host.call<{ streamId: string }>("burrow.play.seek", { playId, at })).streamId,
      },
      webviewPlatform(),
      (reason) => this.#fail(reason),
    );
    this.#heard = this.host.onEvent(STATE_TOPIC, (payload) => {
      const state = payload as PlayState;
      if (state.playId !== played.playId) return;
      if (state.state === "failed") this.#fail(state.error?.message ?? "FFmpeg stopped.");
      else if (steppedDown(this.#last, state)) this.#mse?.resume();
      this.#last = state;
    });
    this.#mse.start();
  }

  #fail(why: string, missing = false): void {
    this.#stop();
    this.failed = { why, missing };
  }

  get #video(): HTMLVideoElement | null {
    return this.renderRoot.querySelector("video");
  }

  /** The element is kept from one file to the next, so it is always told. */
  #set(playback: Playback): void {
    this.playback = playback;
    const video = this.#video;
    if (video) applyPlayback(video, playback);
  }

  #rated(): void {
    const speed = this.#video?.playbackRate;
    if (speed && speed !== this.playback.speed) this.playback = { ...this.playback, speed };
  }

  /** Tells the sidecar to keep converting while Burrow is hidden. */
  #float(floating: boolean): void {
    if (floating === this.#floating) return;
    this.#floating = floating;
    this.host.call("burrow.play.floating", { floating }).catch(() => {});
  }

  #pictureInPicture(): void {
    // A webview that refuses leaves the video where it is.
    this.#video?.requestPictureInPicture().catch(() => {});
  }

  async #choose(next: TrackChoice): Promise<void> {
    const played = this.played;
    if (!played) return;
    const change = changeFor(played.tracks, played.plan !== "direct", this.#choice, next);
    this.#choice = next;
    this.requestUpdate();
    if (change === "replay") return this.#start(this.#video?.currentTime ?? 0);
    if (change === "restream") {
      try {
        await this.host.call("burrow.play.tracks", {
          playId: played.playId,
          audioTrack: audioOf(played.tracks, next),
        });
        this.#mse?.resume();
      } catch (error) {
        this.#fail(message(error));
      }
    }
    await this.#captions();
  }

  /** The chosen text subtitle, drawn by the webview; a picture one is already in the video. */
  async #captions(): Promise<void> {
    const video = this.#video;
    const played = this.played;
    if (!video || !played) return;
    for (const track of video.textTracks) track.mode = "disabled";
    const wanted = subtitleOf(played.tracks, this.#choice);
    if (!wanted || wanted.image) return;
    try {
      const { vtt } = await this.host.call<{ vtt: string }>("burrow.subtitles", {
        uri: this.item.uri,
        track: wanted.id,
      });
      if (this.played !== played || subtitleOf(played.tracks, this.#choice) !== wanted) return;
      const shown = video.addTextTrack("subtitles", trackLabel(wanted, 0));
      for (const cue of parseVtt(vtt)) shown.addCue(new VTTCue(cue.start, cue.end, cue.text));
      shown.mode = "showing";
    } catch {
      // The picture still plays without them.
    }
  }

  #loaded(): void {
    const video = this.#video;
    if (video) applyPlayback(video, this.playback);
    if (video && this.#resumeAt > 0) video.currentTime = this.#resumeAt;
    this.#resumeAt = 0;
    void this.#captions();
  }

  #open(): void {
    this.host
      .request("openers.open", { uri: this.item.uri })
      .catch((error) => this.#fail(message(error)));
  }

  #tracks() {
    const tracks = this.played?.tracks;
    if (!tracks) return nothing;
    const audio = audioOf(tracks, this.#choice);
    const subtitle = subtitleOf(tracks, this.#choice)?.id;
    return html`<div class="tracks">
      ${
        tracks.audio.length > 1
          ? html`<label
              >Audio
              <select
                @change=${(e: Event) =>
                  this.#choose({
                    ...this.#choice,
                    audio: Number((e.target as HTMLSelectElement).value),
                  })}
              >
                ${tracks.audio.map(
                  (track, at) =>
                    html`<option value=${track.id} ?selected=${track.id === audio}>
                      ${trackLabel(track, at)}
                    </option>`,
                )}
              </select></label
            >`
          : nothing
      }
      ${
        tracks.subtitles.length
          ? html`<label
              >Subtitles
              <select
                @change=${(e: Event) => {
                  const value = (e.target as HTMLSelectElement).value;
                  void this.#choose({
                    ...this.#choice,
                    subtitle: value === "" ? null : Number(value),
                  });
                }}
              >
                <option value="" ?selected=${subtitle === undefined}>Off</option>
                ${tracks.subtitles.map(
                  (track, at) =>
                    html`<option value=${track.id} ?selected=${track.id === subtitle}>
                      ${trackLabel(track, at)}
                    </option>`,
                )}
              </select></label
            >`
          : nothing
      }
    </div>`;
  }

  #controls() {
    const { speed, loop } = this.playback;
    return html`<div class="tracks">
      <label
        >Speed
        <select
          @change=${(e: Event) =>
            this.#set({ ...this.playback, speed: Number((e.target as HTMLSelectElement).value) })}
        >
          ${speedsWith(speed).map(
            (each) => html`<option value=${each} .selected=${each === speed}>${each}×</option>`,
          )}
        </select></label
      >
      <label
        ><input
          type="checkbox"
          .checked=${loop}
          @change=${(e: Event) =>
            this.#set({ ...this.playback, loop: (e.target as HTMLInputElement).checked })}
        />
        Loop</label
      >
      ${
        previewKind(this.item) === "video" && canFloat(document, HTMLVideoElement.prototype)
          ? html`<button @click=${() => this.#pictureInPicture()}>Picture in picture</button>`
          : nothing
      }
    </div>`;
  }

  override render() {
    if (this.failed) {
      return html`<p class="note">
          ${this.failed.missing ? "FFmpeg is needed to play this." : this.failed.why}
        </p>
        <button @click=${() => this.#open()}>Open in default app</button>`;
    }
    if (this.idle) return html`<p class="note">Shown in the larger view.</p>`;
    return html`${
      previewKind(this.item) === "audio"
        ? html`<burrow-thumb .host=${this.host} .item=${this.item} .large=${true}></burrow-thumb>`
        : nothing
    }<video
        src=${this.url ?? nothing}
        controls
        @loadedmetadata=${this.#loaded}
        @ratechange=${this.#rated}
        @enterpictureinpicture=${() => this.#float(true)}
        @leavepictureinpicture=${() => this.#float(false)}
      ></video>
      ${this.#controls()} ${this.#tracks()}`;
  }

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      min-height: 0;
      gap: 6px;
    }
    video {
      max-width: 100%;
      max-height: 100%;
      min-height: 0;
      object-fit: contain;
    }
    burrow-thumb {
      --thumb: min(240px, 100%);
      flex: 0 1 auto;
      min-height: 0;
    }
    .tracks {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12px;
    }
    .note {
      text-align: center;
      opacity: 0.7;
    }
  `;
}
customElements.define("burrow-player", BurrowPlayer);
