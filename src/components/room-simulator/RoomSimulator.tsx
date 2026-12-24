import { useEffect, useRef, useState } from "react";
import type {
  ComponentPropsWithRef,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import panzoom from "panzoom";
import { styles } from "./styles";

type Vec3 = [number, number, number];
type Pattern = "omni" | "cardioid";
type Channel = "L" | "R";
type OutputMode = "headphones" | "microphones";
type Preset = "u-corridor" | "shoebox" | "cylinder" | "sphere" | "ring" | "echo-hall";

type Device = {
  x: number;
  y: number;
  z: number;
  yaw: number;
};

type AcousticPath = {
  kind: "reflection" | "diffraction";
  order: number;
  points: Vec3[];
  distance: number;
  delay: number;
  bandAmplitudes: number[];
};

type Simulation = {
  early: Float32Array<ArrayBuffer>;
  tail: Float32Array<ArrayBuffer>;
  combined: Float32Array<ArrayBuffer>;
  paths: AcousticPath[];
  sampledRays: Array<{ points: Vec3[] }>;
  stats: { captures: number; rt60: number };
  binauralEarly?: { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> };
};

type Playback = {
  combinedUrl: string;
  earlyUrl: string;
  tailUrl: string;
  pathCount: number;
  diffractionCount: number;
  captures: number;
  rt60: string;
  renderTime: string;
  outputMode: OutputMode;
};

type DemoState = {
  version: number;
  label: string;
  configuration: {
    preset: Preset;
    source: Vec3;
    head: { position: Vec3; yaw: number };
    hrtfProfile: string;
    rayCount: number;
  };
  paths: AcousticPath[];
  sampledRays: Array<{ points: Vec3[] }>;
  stats: { captures: number; rt60: number };
};

const SCATTERING = [0.05, 0.07, 0.1, 0.16, 0.25, 0.38, 0.52, 0.65];
const ABSORPTION = [0.12, 0.12, 0.15, 0.18, 0.22, 0.3, 0.42, 0.5];

const ROOMS = [
  {
    id: "u-corridor",
    label: "U Corridor",
    ready: true,
    icon: "M8 6v31h22V19h22v18h22V6H8Z",
  },
  { id: "shoebox", label: "Shoebox", ready: true, icon: "M8 8h66v29H8Z" },
  {
    id: "cylinder",
    label: "Cylinder",
    ready: true,
    icon: "M11 13c0-4 13-7 30-7s30 3 30 7v19c0 4-13 7-30 7s-30-3-30-7V13Z",
  },
  {
    id: "sphere",
    label: "Sphere",
    ready: true,
    icon: "M41 4a18 18 0 1 0 0 36 18 18 0 1 0 0-36Zm0 0c10 8 10 28 0 36m0-36c-10 8-10 28 0 36M24 17h34M24 27h34",
  },
  {
    id: "ring",
    label: "Ring",
    ready: true,
    icon: "M10 22c0-8 14-14 31-14s31 6 31 14-14 14-31 14S10 30 10 22Zm16 0c0 3 7 6 15 6s15-3 15-6-7-6-15-6-15 3-15 6Z",
  },
  {
    id: "echo-hall",
    label: "Echo Hall",
    ready: true,
    icon: "M8 37V8h66v29M24 37V20c0-8 10-8 10 0v17M48 37V20c0-8 10-8 10 0v17",
  },
] as const;

const QUALITIES = [
  { rays: 20_000, label: "Quick", detail: "Fast preview" },
  { rays: 100_000, label: "Balanced", detail: "Everyday use" },
  { rays: 500_000, label: "Detailed", detail: "Longer wait" },
] as const;

const HRTF_PROFILES = [
  { id: "pp96", label: "Reference head" },
  { id: "pp3", label: "Human profile 01" },
  { id: "pp13", label: "Human profile 02" },
  { id: "pp21", label: "Human profile 03" },
  { id: "pp28", label: "Human profile 04" },
  { id: "pp29", label: "Human profile 05" },
  { id: "pp32", label: "Human profile 06" },
  { id: "pp34", label: "Human profile 07" },
  { id: "pp40", label: "Human profile 08" },
  { id: "pp46", label: "Human profile 09" },
  { id: "pp51", label: "Human profile 10" },
  { id: "pp58", label: "Human profile 11" },
  { id: "pp75", label: "Human profile 12" },
  { id: "pp83", label: "Human profile 13" },
  { id: "pp86", label: "Human profile 14" },
  { id: "pp87", label: "Human profile 15" },
  { id: "pp88", label: "Human profile 16" },
] as const;

const DEFAULT_SOURCE: Device = { x: 1.4, y: 6.2, z: 1.4, yaw: 0 };
const DEFAULT_RECEIVERS: Record<Channel, Device> = {
  L: { x: 6.25, y: 4.28, z: 1.4, yaw: 90 },
  R: { x: 6.35, y: 4.12, z: 1.4, yaw: 90 },
};

const HALF_EAR_SPACING_METRES = 0.09;

function headphoneEarPositions(head: Device): Record<Channel, Vec3> {
  const yaw = (head.yaw * Math.PI) / 180;
  const leftX = -Math.sin(yaw) * HALF_EAR_SPACING_METRES;
  const leftY = Math.cos(yaw) * HALF_EAR_SPACING_METRES;
  return {
    L: [head.x + leftX, head.y + leftY, head.z],
    R: [head.x - leftX, head.y - leftY, head.z],
  };
}

function defaultDevices(preset: Preset) {
  if (preset === "echo-hall") {
    return {
      source: { x: 0.9, y: 4, z: 1.4, yaw: 0 },
      receivers: {
        L: { x: 7.05, y: 4.08, z: 1.4, yaw: 180 },
        R: { x: 7.05, y: 3.92, z: 1.4, yaw: 180 },
      } satisfies Record<Channel, Device>,
    };
  }
  return {
    source: { ...DEFAULT_SOURCE },
    receivers: {
      L: { ...DEFAULT_RECEIVERS.L },
      R: { ...DEFAULT_RECEIVERS.R },
    },
  };
}

function HardwareButton({
  tone = "light",
  selected = false,
  icon = false,
  wide = false,
  children,
  ...props
}: ComponentPropsWithRef<"button"> & {
  tone?: "light" | "dark" | "orange" | "blue";
  selected?: boolean;
  icon?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  const isTab = props.role === "tab";
  return (
    <button
      {...props}
      {...stylex.props(
        styles.button,
        tone === "dark" && styles.darkButton,
        tone === "orange" && styles.orangeButton,
        tone === "blue" && styles.blueButton,
        selected && styles.selectedButton,
        tone === "blue" && selected && styles.selectedBlueButton,
        icon && styles.iconButton,
        wide && styles.wideButton,
      )}
      aria-pressed={!isTab && selected ? true : undefined}
      aria-selected={isTab ? selected : undefined}
    >
      {children}
    </button>
  );
}

function SelectControl({
  label,
  children,
  ...props
}: ComponentPropsWithRef<"select"> & { label: ReactNode }) {
  return (
    <label {...stylex.props(styles.controlField)}>
      <span {...stylex.props(styles.controlLabel)}>{label}</span>
      <select {...props} {...stylex.props(styles.input)}>
        {children}
      </select>
    </label>
  );
}

function PositionFields({ value, onChange }: { value: Device; onChange: (next: Device) => void }) {
  return (
    <fieldset {...stylex.props(styles.fieldset)}>
      <legend {...stylex.props(styles.legend)}>Position / metres</legend>
      <div {...stylex.props(styles.triplet)}>
        {(["x", "y", "z"] as const).map((axis) => (
          <label key={axis} {...stylex.props(styles.fieldLabel)}>
            {axis.toUpperCase()}
            <input
              {...stylex.props(styles.input)}
              type="number"
              name={`${axis}-position`}
              step="0.1"
              value={value[axis]}
              onChange={(event) => onChange({ ...value, [axis]: Number(event.target.value) })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DirectionFields({
  value,
  pattern,
  onDevice,
  onPattern,
}: {
  value: Device;
  pattern: Pattern;
  onDevice: (next: Device) => void;
  onPattern: (next: Pattern) => void;
}) {
  return (
    <fieldset {...stylex.props(styles.fieldset)}>
      <legend {...stylex.props(styles.legend)}>Direction</legend>
      <SelectControl
        label="Pickup"
        name="pickup-pattern"
        value={pattern}
        onChange={(event) => onPattern(event.target.value as Pattern)}
      >
        <option value="omni">Omnidirectional</option>
        <option value="cardioid">Cardioid</option>
      </SelectControl>
      <label {...stylex.props(styles.selectRow)}>
        Angle
        <input
          type="range"
          name="direction-yaw"
          min="0"
          max="359"
          value={value.yaw}
          onChange={(event) => onDevice({ ...value, yaw: Number(event.target.value) })}
          aria-label={`Direction ${value.yaw} degrees`}
        />
      </label>
    </fieldset>
  );
}

function RoomPicker({ preset, onChange }: { preset: Preset; onChange: (preset: Preset) => void }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = ROOMS.find((room) => room.id === preset)!;

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof PointerEvent && menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      if (event instanceof KeyboardEvent) triggerRef.current?.focus();
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);

  return (
    <div ref={menuRef} {...stylex.props(styles.roomMenu)}>
      <HardwareButton
        ref={triggerRef}
        wide
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="room-preset-list"
      >
        <span {...stylex.props(styles.small)}>Room</span>
        {selected.label}
        <span aria-hidden="true">⌄</span>
      </HardwareButton>
      {open && (
        <div id="room-preset-list" {...stylex.props(styles.roomPopover)} aria-label="Room presets">
          {ROOMS.filter((room) => room.ready).map((room) => (
            <button
              key={room.id}
              type="button"
              aria-current={room.id === preset ? "true" : undefined}
              {...stylex.props(
                styles.button,
                styles.preset,
                room.id === preset && styles.selectedButton,
              )}
              onClick={() => {
                onChange(room.id as Preset);
                setOpen(false);
              }}
            >
              <span {...stylex.props(styles.presetIcon)} aria-hidden="true">
                <svg
                  width="62"
                  height="38"
                  viewBox="0 0 82 44"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
                  <path d={room.icon} />
                </svg>
              </span>
              <span>
                <strong>{room.label}</strong>
                <br />
                <small {...stylex.props(styles.small)}>Ready</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function QualitySelector({ value, onChange }: { value: number; onChange: (rays: number) => void }) {
  return (
    <SelectControl
      label="QUALITY"
      name="simulation-quality"
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {QUALITIES.map((quality) => (
        <option key={quality.rays} value={quality.rays}>
          {quality.label}
        </option>
      ))}
    </SelectControl>
  );
}

function SourcePanel({
  source,
  pattern,
  audio,
  recording,
  onSource,
  onPattern,
  onFile,
  onRecord,
  transport,
}: {
  source: Device;
  pattern: Pattern;
  audio: File | null;
  recording: boolean;
  onSource: (next: Device) => void;
  onPattern: (next: Pattern) => void;
  onFile: (file: File | null) => void;
  onRecord: () => void;
  transport: ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [originalAudioUrl, setOriginalAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!audio) {
      setOriginalAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audio);
    setOriginalAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  return (
    <aside {...stylex.props(styles.sidePanel, styles.sourcePanel)}>
      <div {...stylex.props(styles.panelNav)}>
        <a href="/" {...stylex.props(styles.brand)}>
          ROOM / SIGNAL
        </a>
      </div>
      <div {...stylex.props(styles.panelTitle)}>
        <span {...stylex.props(styles.dot)} />
        <span {...stylex.props(styles.panelTitleText)}>
          <strong {...stylex.props(styles.titleStrong)}>SPEAKER 01</strong>
          <small {...stylex.props(styles.small)}>Starts with the experiment</small>
        </span>
      </div>
      <div {...stylex.props(styles.audioSlot)}>
        <span {...stylex.props(styles.reel)} aria-hidden="true">
          <span {...stylex.props(styles.reelInner)} />
        </span>
        <span {...stylex.props(styles.truncate)}>
          <strong>{audio?.name ?? "No audio"}</strong>
          <br />
          <small {...stylex.props(styles.small)}>
            {audio
              ? `${Math.round(audio.size / 1024)} KB · kept on device`
              : "Upload or record a clip"}
          </small>
        </span>
        {originalAudioUrl && (
          <audio
            {...stylex.props(styles.originalAudio)}
            aria-label="Play the original audio"
            src={originalAudioUrl}
            controls
            preload="metadata"
          />
        )}
      </div>
      <input
        ref={fileRef}
        id="room-audio-file"
        {...stylex.props(styles.fileInput)}
        type="file"
        tabIndex={-1}
        aria-hidden="true"
        accept="audio/*"
        onChange={(event) => onFile(event.target.files?.[0] ?? null)}
      />
      <div {...stylex.props(styles.keyRow)}>
        <HardwareButton onClick={() => fileRef.current?.click()}>UPLOAD</HardwareButton>
        <HardwareButton tone={recording ? "orange" : "light"} onClick={onRecord}>
          {recording ? "STOP" : "RECORD"}
        </HardwareButton>
      </div>
      {transport}
      <details {...stylex.props(styles.disclosure)}>
        <summary {...stylex.props(styles.summary)}>
          <span>Placement & direction</span>
          <span>Edit</span>
        </summary>
        <div {...stylex.props(styles.disclosureBody)}>
          <PositionFields value={source} onChange={onSource} />
          <DirectionFields
            value={source}
            pattern={pattern}
            onDevice={onSource}
            onPattern={onPattern}
          />
        </div>
      </details>
      <p {...stylex.props(styles.note)}>
        Drag the orange speaker to move it. Hold Alt while dragging to rotate it.
      </p>
    </aside>
  );
}

function ReceiverPanel({
  receivers,
  active,
  pattern,
  levels,
  outputMode,
  hrtfProfile,
  rendering,
  onActive,
  onReceiver,
  onPattern,
  onOutputMode,
  onHrtfProfile,
  onHelp,
}: {
  receivers: Record<Channel, Device>;
  active: Channel;
  pattern: Pattern;
  levels: Record<Channel, number>;
  outputMode: OutputMode;
  hrtfProfile: string;
  rendering: boolean;
  onActive: (channel: Channel) => void;
  onReceiver: (channel: Channel, next: Device) => void;
  onPattern: (next: Pattern) => void;
  onOutputMode: (mode: OutputMode) => void;
  onHrtfProfile: (profile: string) => void;
  onHelp: () => void;
}) {
  const headphones = outputMode === "headphones";
  return (
    <aside {...stylex.props(styles.sidePanel, styles.rightPanel)}>
      <div {...stylex.props(styles.panelNav)}>
        <a
          href="https://github.com/NikhilVerma/room-signal"
          target="_blank"
          rel="noreferrer"
          {...stylex.props(styles.button)}
        >
          SOURCE
        </a>
        <HardwareButton onClick={onHelp}>HOW TO USE</HardwareButton>
      </div>
      <div {...stylex.props(styles.panelTitle)}>
        <span {...stylex.props(styles.dot, styles.blueDot)} />
        <span {...stylex.props(styles.panelTitleText)}>
          <strong {...stylex.props(styles.titleStrong)}>
            {headphones ? "HEADPHONE RECEIVER" : "STEREO RECEIVER"}
          </strong>
          <small {...stylex.props(styles.small)}>
            {headphones ? "One head · two ears" : "Left and right microphones"}
          </small>
        </span>
      </div>
      <div {...stylex.props(styles.receiverSetup)}>
        <SelectControl
          label="Output"
          name="output-mode"
          value={outputMode}
          disabled={rendering}
          onChange={(event) => onOutputMode(event.target.value as OutputMode)}
        >
          <option value="headphones">Headphones</option>
          <option value="microphones">Stereo microphones</option>
        </SelectControl>
        {headphones && (
          <SelectControl
            label="Head model"
            name="head-profile"
            value={hrtfProfile}
            disabled={rendering}
            onChange={(event) => onHrtfProfile(event.target.value)}
          >
            {HRTF_PROFILES.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.label}
              </option>
            ))}
          </SelectControl>
        )}
      </div>
      {!headphones && (
        <div {...stylex.props(styles.tabs)} role="tablist" aria-label="Microphone channel">
          {(["L", "R"] as const).map((channel) => (
            <HardwareButton
              key={channel}
              role="tab"
              tone={active === channel ? "blue" : "light"}
              selected={active === channel}
              tabIndex={active === channel ? 0 : -1}
              onClick={() => onActive(channel)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                onActive(channel === "L" ? "R" : "L");
                const tabs =
                  event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]',
                  );
                tabs?.[channel === "L" ? 1 : 0]?.focus();
              }}
            >
              MIC {channel}
            </HardwareButton>
          ))}
        </div>
      )}
      <details {...stylex.props(styles.disclosure)}>
        <summary {...stylex.props(styles.summary)}>
          <span>{headphones ? "Placement & direction" : "Placement & pickup"}</span>
          <span>Edit</span>
        </summary>
        <div {...stylex.props(styles.disclosureBody)}>
          <PositionFields
            value={receivers[headphones ? "L" : active]}
            onChange={(next) => onReceiver(headphones ? "L" : active, next)}
          />
          {headphones ? (
            <fieldset {...stylex.props(styles.fieldset)}>
              <legend {...stylex.props(styles.legend)}>Head direction</legend>
              <label {...stylex.props(styles.selectRow)}>
                Angle
                <input
                  type="range"
                  name="head-yaw"
                  min="0"
                  max="359"
                  value={receivers.L.yaw}
                  onChange={(event) =>
                    onReceiver("L", {
                      ...receivers.L,
                      yaw: Number(event.target.value),
                    })
                  }
                  aria-label={`Head direction ${receivers.L.yaw} degrees`}
                />
              </label>
            </fieldset>
          ) : (
            <DirectionFields
              value={receivers[active]}
              pattern={pattern}
              onDevice={(next) => onReceiver(active, next)}
              onPattern={onPattern}
            />
          )}
        </div>
      </details>
      <div
        {...stylex.props(styles.meters)}
        aria-label={headphones ? "Ear levels" : "Microphone levels"}
      >
        {(["L", "R"] as const).map((channel) => (
          <div key={channel} {...stylex.props(styles.meterRow)}>
            <span>{headphones ? `EAR ${channel}` : `MIC ${channel}`}</span>
            <span {...stylex.props(styles.meterTrack)}>
              <span
                {...stylex.props(styles.meterFill)}
                style={{ transform: `scaleX(${levels[channel]})` }}
              />
            </span>
            <output>
              {levels[channel] > 0.02 ? `${(levels[channel] * 60 - 60).toFixed(1)} dB` : "—"}
            </output>
          </div>
        ))}
      </div>
      <p {...stylex.props(styles.note)}>
        {headphones
          ? "Drag the blue head to move it. Hold Alt while dragging to turn and hear the room from a new direction."
          : "Drag either blue microphone. The pair becomes the left and right channels of the result."}
      </p>
    </aside>
  );
}

function roomPolygon(preset: Preset): Array<[number, number]> {
  if (preset === "echo-hall")
    return [
      [0.25, 2],
      [7.75, 2],
      [7.75, 6],
      [0.25, 6],
    ];
  if (preset === "cylinder" || preset === "sphere" || preset === "ring")
    return Array.from({ length: 64 }, (_, index) => {
      const angle = (2 * Math.PI * index) / 64;
      return [4 + 3.76 * Math.cos(angle), 4 + 3.76 * Math.sin(angle)];
    });
  return preset === "shoebox"
    ? [
        [0, 0],
        [8, 0],
        [8, 8],
        [0, 8],
      ]
    : [
        [0, 0],
        [8, 0],
        [8, 8],
        [5, 8],
        [5, 3],
        [3, 3],
        [3, 8],
        [0, 8],
      ];
}

function roomHoles(preset: Preset): Array<Array<[number, number]>> {
  if (preset !== "ring") return [];
  return [
    Array.from({ length: 64 }, (_, index) => {
      const angle = (2 * Math.PI * index) / 64;
      return [4 + 1.92 * Math.cos(angle), 4 + 1.92 * Math.sin(angle)];
    }),
  ];
}

function pointInPolygon(point: [number, number], polygon: Array<[number, number]>) {
  let inside = false;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    if (a[1] > point[1] !== b[1] > point[1]) {
      const crossing = ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (point[0] < crossing) inside = !inside;
    }
  }
  return inside;
}

function RoomStage({
  preset,
  source,
  receivers,
  simulations,
  outputMode,
  onMove,
  onRotate,
  activeReceiver,
  onSelect,
}: {
  preset: Preset;
  source: Device;
  receivers: Record<Channel, Device>;
  simulations: Record<Channel, Simulation> | null;
  outputMode: OutputMode;
  onMove: (kind: "source" | "L" | "R", point: [number, number]) => void;
  onRotate: (kind: "source" | "L" | "R", point: [number, number]) => void;
  activeReceiver: Channel;
  onSelect: (kind: "source" | "L" | "R") => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const panRef = useRef<ReturnType<typeof panzoom> | null>(null);
  const fittedViewRef = useRef<{ x: number; y: number; scale: number } | null>(null);
  const dragRef = useRef<{
    kind: "source" | "L" | "R";
    rotate: boolean;
  } | null>(null);
  const padding = 64;
  const scale = 84;
  const project = (point: Vec3 | [number, number]): [number, number] => [
    padding + point[0] * scale,
    padding + (8 - point[1]) * scale,
  ];
  const polygon = roomPolygon(preset);
  const holes = roomHoles(preset);
  const roomPath = [polygon, ...holes]
    .map((loop) => {
      const points = loop.map(project);
      return `M ${points.map((point) => point.join(" ")).join(" L ")} Z`;
    })
    .join(" ");
  const pointInRoom = (point: [number, number]) =>
    pointInPolygon(point, polygon) && !holes.some((hole) => pointInPolygon(point, hole));

  useEffect(() => {
    if (!worldRef.current) return;
    const controller = panzoom(worldRef.current, {
      minZoom: 0.65,
      maxZoom: 7,
      smoothScroll: false,
      zoomSpeed: 0.075,
      filterKey: () => true,
      beforeMouseDown: (event) =>
        Boolean((event.target as Element | null)?.closest?.("[data-device]")),
    });
    panRef.current = controller;
    const captureFit = requestAnimationFrame(() => {
      const transform = controller.getTransform();
      fittedViewRef.current = { ...transform };
    });
    return () => {
      cancelAnimationFrame(captureFit);
      controller.dispose();
    };
  }, []);

  const pointerPoint = (event: ReactPointerEvent<SVGSVGElement>): [number, number] | null => {
    if (!svgRef.current || !worldRef.current) return null;
    const matrix = worldRef.current.getScreenCTM();
    if (!matrix) return null;
    const point = svgRef.current.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    return [(local.x - padding) / scale, 8 - (local.y - padding) / scale];
  };

  const startDrag = (event: ReactPointerEvent<SVGGElement>, kind: "source" | "L" | "R") => {
    event.preventDefault();
    event.stopPropagation();
    onSelect(kind);
    dragRef.current = { kind, rotate: event.altKey };
    svgRef.current?.setPointerCapture(event.pointerId);
  };

  const moveDeviceWithKeyboard = (
    event: ReactKeyboardEvent<SVGGElement>,
    kind: "source" | "L" | "R",
  ) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const device = kind === "source" ? source : receivers[kind];
    const step = event.shiftKey ? 0.5 : 0.1;
    if (event.altKey) {
      const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
      const yaw = (device.yaw + direction * (event.shiftKey ? 15 : 5) + 360) % 360;
      onRotate(kind, [
        device.x + Math.cos((yaw * Math.PI) / 180),
        device.y + Math.sin((yaw * Math.PI) / 180),
      ]);
      return;
    }
    const next: [number, number] = [
      device.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0),
      device.y + (event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0),
    ];
    if (pointInRoom(next)) onMove(kind, next);
  };

  const nodes: Array<{
    kind: "source" | "L" | "R";
    device: Device;
    color: string;
    label: string;
  }> = [
    { kind: "source", device: source, color: "#d6532f", label: "SPEAKER" },
    ...(outputMode === "headphones"
      ? [{ kind: "L" as const, device: receivers.L, color: "#2877a8", label: "HEAD" }]
      : [
          { kind: "L" as const, device: receivers.L, color: "#2877a8", label: "MIC L" },
          { kind: "R" as const, device: receivers.R, color: "#2877a8", label: "MIC R" },
        ]),
  ];

  return (
    <main {...stylex.props(styles.canvasWrap)}>
      <div {...stylex.props(styles.canvasControls)}>
        <HardwareButton
          icon
          aria-label="Zoom out"
          onClick={() => panRef.current?.smoothZoom(400, 330, 0.75)}
        >
          <svg {...stylex.props(styles.controlIcon)} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </HardwareButton>
        <HardwareButton
          icon
          aria-label="Reset view"
          onClick={() => {
            const controller = panRef.current;
            const fitted = fittedViewRef.current;
            if (!controller || !fitted) return;
            controller.zoomAbs(0, 0, fitted.scale);
            controller.moveTo(fitted.x, fitted.y);
          }}
        >
          <svg {...stylex.props(styles.controlIcon)} viewBox="0 0 24 24" aria-hidden="true">
            <path d="m4 11 8-7 8 7v9H4Z" />
            <path d="M9 20v-6h6v6" />
          </svg>
        </HardwareButton>
        <HardwareButton
          icon
          aria-label="Zoom in"
          onClick={() => panRef.current?.smoothZoom(400, 330, 1.25)}
        >
          <svg {...stylex.props(styles.controlIcon)} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </HardwareButton>
      </div>
      <svg
        ref={svgRef}
        {...stylex.props(styles.canvas)}
        viewBox="-48 -48 896 896"
        aria-label="Interactive top view of the room"
        focusable="false"
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          const point = pointerPoint(event);
          if (!point) return;
          if (drag.rotate) onRotate(drag.kind, point);
          else if (pointInRoom(point)) onMove(drag.kind, point);
        }}
        onPointerUp={(event) => {
          dragRef.current = null;
          if (svgRef.current?.hasPointerCapture(event.pointerId))
            svgRef.current.releasePointerCapture(event.pointerId);
        }}
      >
        <g ref={worldRef}>
          <path
            d={roomPath}
            fill="#f5f4ef"
            fillRule="evenodd"
            stroke="#20221f"
            strokeWidth="14"
            strokeLinejoin="round"
          />
          {simulations &&
            (outputMode === "headphones" ? (["L"] as const) : (["L", "R"] as const)).flatMap(
              (channel) => [
                ...simulations[channel].sampledRays.map((ray, index) => (
                  <polyline
                    key={`${channel}-ray-${index}`}
                    points={ray.points
                      .map(project)
                      .map((point) => point.join(","))
                      .join(" ")}
                    fill="none"
                    stroke={channel === "L" ? "#6ca3b9" : "#80aab7"}
                    strokeOpacity="0.16"
                    strokeWidth="1.6"
                    vectorEffect="non-scaling-stroke"
                  />
                )),
                ...simulations[channel].paths.map((path, index) => (
                  <polyline
                    key={`${channel}-path-${index}`}
                    points={path.points
                      .map(project)
                      .map((point) => point.join(","))
                      .join(" ")}
                    fill="none"
                    stroke={path.kind === "diffraction" ? "#d6532f" : "#3f7d77"}
                    strokeOpacity="0.58"
                    strokeWidth="2.4"
                    vectorEffect="non-scaling-stroke"
                  />
                )),
              ],
            )}
          {nodes.map(({ kind, device, color, label }) => {
            const [x, y] = project([device.x, device.y]);
            const labelOffsetY =
              outputMode === "headphones" ? 0 : kind === "L" ? -13 : kind === "R" ? 13 : 0;
            const labelWidth = kind === "source" ? 72 : 50;
            return (
              <g
                key={kind}
                data-device={kind}
                role="button"
                tabIndex={0}
                aria-label={`${label}, x ${device.x.toFixed(1)} metres, y ${device.y.toFixed(1)} metres, direction ${device.yaw} degrees. Arrow keys move; Shift moves farther; Alt plus arrow keys rotates.`}
                onPointerDown={(event) => startDrag(event, kind)}
                onFocus={() => onSelect(kind)}
                onKeyDown={(event) => moveDeviceWithKeyboard(event, kind)}
                {...stylex.props(
                  styles.deviceNode,
                  kind !== "source" && activeReceiver === kind && styles.activeDeviceNode,
                )}
              >
                <circle cx={x} cy={y} r="24" fill={color} opacity="0.12" />
                <circle cx={x} cy={y} r="17" fill={color} stroke="#fff" strokeWidth="3" />
                <path
                  d={`M ${x - 10} ${y - 3.5} H ${x} V ${y - 7.5} L ${x + 11} ${y} L ${x} ${y + 7.5} V ${y + 3.5} H ${x - 10} Z`}
                  fill="#fff"
                  transform={`rotate(${-device.yaw} ${x} ${y})`}
                />
                <rect
                  x={x + 25}
                  y={y - 11 + labelOffsetY}
                  width={labelWidth}
                  height="22"
                  rx="3"
                  fill="#20221f"
                />
                <text
                  x={x + 32}
                  y={y + 4 + labelOffsetY}
                  fill="#fbfaf6"
                  fontSize="11"
                  fontWeight="800"
                  letterSpacing="0.5"
                >
                  {label}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      <div {...stylex.props(styles.canvasHint)}>
        Scroll or pinch to zoom · drag empty space to pan · Alt + drag to rotate
      </div>
    </main>
  );
}

function ExperimentTransport({
  preset,
  onPreset,
  rayCount,
  onRayCount,
  status,
  error,
  audioReady,
  rendering,
  playbackAvailable,
  playbackStale,
  onResetPositions,
  onOpenPlayback,
  onRun,
  runButtonRef,
}: {
  preset: Preset;
  onPreset: (preset: Preset) => void;
  rayCount: number;
  onRayCount: (rays: number) => void;
  status: string;
  error: boolean;
  audioReady: boolean;
  rendering: boolean;
  playbackAvailable: boolean;
  playbackStale: boolean;
  onResetPositions: () => void;
  onOpenPlayback: () => void;
  onRun: () => void;
  runButtonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <section {...stylex.props(styles.experimentTransport)} aria-label="Experiment controls">
      <RoomPicker preset={preset} onChange={onPreset} />
      <QualitySelector value={rayCount} onChange={onRayCount} />
      <span {...stylex.props(styles.transportStatus, error && styles.error)} role="status">
        {status}
      </span>
      {playbackAvailable && (
        <HardwareButton tone="dark" onClick={onOpenPlayback}>
          {playbackStale ? "PLAY PREVIOUS" : "PLAY RESULT"}
        </HardwareButton>
      )}
      <div {...stylex.props(styles.transportActions)}>
        <HardwareButton onClick={onResetPositions}>RESET</HardwareButton>
        <HardwareButton
          ref={runButtonRef}
          tone="orange"
          disabled={!audioReady || rendering}
          onClick={onRun}
        >
          {rendering && <span {...stylex.props(styles.spinner)} aria-hidden="true" />}
          {rendering ? "RUNNING" : "RUN & PLAY"}
        </HardwareButton>
      </div>
    </section>
  );
}

function encodeStereoWav(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>, sampleRate: number) {
  const frames = Math.max(left.length, right.length);
  const buffer = new ArrayBuffer(44 + frames * 8);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) =>
    [...text].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + frames * 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 8, true);
  view.setUint16(32, 8, true);
  view.setUint16(34, 32, true);
  write(36, "data");
  view.setUint32(40, frames * 8, true);
  for (let index = 0; index < frames; index += 1) {
    view.setFloat32(44 + index * 8, left[index] ?? 0, true);
    view.setFloat32(48 + index * 8, right[index] ?? 0, true);
  }
  return buffer;
}

async function decodeMono(file: File, sampleRate: number) {
  const context = new AudioContext({ sampleRate });
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      const data = decoded.getChannelData(channel);
      for (let index = 0; index < mono.length; index += 1)
        mono[index] += data[index] / decoded.numberOfChannels;
    }
    return mono;
  } finally {
    await context.close();
  }
}

async function convolve(
  input: Float32Array<ArrayBuffer>,
  response: Float32Array<ArrayBuffer>,
  sampleRate: number,
) {
  const context = new OfflineAudioContext(1, input.length + response.length - 1, sampleRate);
  const inputBuffer = context.createBuffer(1, input.length, sampleRate);
  inputBuffer.copyToChannel(input, 0);
  const responseBuffer = context.createBuffer(1, response.length, sampleRate);
  responseBuffer.copyToChannel(response, 0);
  const source = context.createBufferSource();
  const convolver = context.createConvolver();
  convolver.normalize = false;
  source.buffer = inputBuffer;
  convolver.buffer = responseBuffer;
  source.connect(convolver).connect(context.destination);
  source.start();
  return (await context.startRendering()).getChannelData(0).slice();
}

function runWorker(
  config: Record<string, unknown>,
  onProgress: (message: string) => void,
): Promise<Simulation> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/room-simulator/room-acoustics-worker.js", {
      type: "module",
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{ type: string; message?: string } & Simulation>) => {
      if (data.type === "progress" && data.message) onProgress(data.message);
      if (data.type === "complete") {
        worker.terminate();
        resolve(data);
      }
      if (data.type === "error") {
        worker.terminate();
        reject(new Error(data.message ?? "Simulation failed"));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message));
    };
    worker.postMessage(config);
  });
}

function runHeadProfileWorker(
  config: Record<string, unknown>,
  onProgress: (message: string) => void,
): Promise<{ left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/room-simulator/room-acoustics-worker.js", {
      type: "module",
    });
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      type: string;
      message?: string;
      binauralEarly?: { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> };
    }>) => {
      if (data.type === "progress" && data.message) onProgress(data.message);
      if (data.type === "head-profile-complete" && data.binauralEarly) {
        worker.terminate();
        resolve(data.binauralEarly);
      }
      if (data.type === "error") {
        worker.terminate();
        reject(new Error(data.message ?? "Head profile processing failed"));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message));
    };
    worker.postMessage({ ...config, task: "head-profile" });
  });
}

function audioUrl(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>, sampleRate: number) {
  return URL.createObjectURL(
    new Blob([encodeStereoWav(left, right, sampleRate)], { type: "audio/wav" }),
  );
}

function PlaybackDrawer({
  result,
  stale,
  loop,
  focusOnOpen,
  onLoop,
  onClose,
}: {
  result: Playback;
  stale: boolean;
  loop: boolean;
  focusOnOpen: boolean;
  onLoop: () => void;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnOpen) headingRef.current?.focus();
  }, [focusOnOpen]);

  return (
    <section {...stylex.props(styles.drawer)} role="region" aria-labelledby="playback-title">
      <span {...stylex.props(styles.panelTitleText)}>
        <h2
          id="playback-title"
          ref={headingRef}
          tabIndex={-1}
          {...stylex.props(styles.drawerTitle)}
        >
          ROOM PLAYBACK
        </h2>
        <small {...stylex.props(styles.small)}>
          {stale
            ? "Previous result · run again to update"
            : result.outputMode === "headphones"
              ? "Binaural render · listen on headphones"
              : "What the stereo pair captured"}
        </small>
      </span>
      <audio
        {...stylex.props(styles.audio)}
        src={result.combinedUrl}
        controls
        autoPlay
        loop={loop}
      />
      <div {...stylex.props(styles.drawerActions)}>
        <HardwareButton selected={loop} onClick={onLoop}>
          {loop ? "LOOP ON" : "LOOP"}
        </HardwareButton>
        <details {...stylex.props(styles.drawerActionSlot)}>
          <summary {...stylex.props(styles.button)}>DETAILS</summary>
          <div {...stylex.props(styles.detailsPopover)}>
            <div {...stylex.props(styles.detailsAudio)}>
              <label>
                <small {...stylex.props(styles.small)}>Direct and early</small>
                <audio {...stylex.props(styles.audio)} src={result.earlyUrl} controls />
              </label>
              <label>
                <small {...stylex.props(styles.small)}>Room tail</small>
                <audio {...stylex.props(styles.audio)} src={result.tailUrl} controls />
              </label>
            </div>
            <dl {...stylex.props(styles.metrics)}>
              {[
                ["Early paths", result.pathCount],
                ["Around corners", result.diffractionCount],
                ["Tail captures", result.captures],
                ["Decay", result.rt60],
                ["Render", result.renderTime],
              ].map(([label, value]) => (
                <div key={label} {...stylex.props(styles.metric)}>
                  <dt {...stylex.props(styles.small)}>{label}</dt>
                  <dd {...stylex.props(styles.metricValue)}>{value}</dd>
                </div>
              ))}
            </dl>
            <small {...stylex.props(styles.note)}>
              Diagnostic view. Corner diffraction is an approximation; absolute tail calibration
              remains under validation.
            </small>
          </div>
        </details>
        <a
          href={result.combinedUrl}
          download="room-simulator-stereo.wav"
          {...stylex.props(styles.button, styles.darkButton)}
        >
          DOWNLOAD
        </a>
        <HardwareButton onClick={onClose}>CLOSE</HardwareButton>
      </div>
    </section>
  );
}

export default function RoomSimulator() {
  const [preset, setPreset] = useState<Preset>("u-corridor");
  const [outputMode, setOutputMode] = useState<OutputMode>("headphones");
  const [hrtfProfile, setHrtfProfile] = useState("pp96");
  const [source, setSource] = useState<Device>({ ...DEFAULT_SOURCE });
  const [receivers, setReceivers] = useState<Record<Channel, Device>>({
    L: { ...DEFAULT_RECEIVERS.L },
    R: { ...DEFAULT_RECEIVERS.R },
  });
  const [activeReceiver, setActiveReceiver] = useState<Channel>("L");
  const [sourcePattern, setSourcePattern] = useState<Pattern>("omni");
  const [microphonePattern, setMicrophonePattern] = useState<Pattern>("omni");
  const [rayCount, setRayCount] = useState(20_000);
  const [audio, setAudio] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const [status, setStatus] = useState("Add audio to begin");
  const [error, setError] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [simulations, setSimulations] = useState<Record<Channel, Simulation> | null>(null);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [playbackCollapsed, setPlaybackCollapsed] = useState(false);
  const [playbackStale, setPlaybackStale] = useState(false);
  const [playbackShouldFocus, setPlaybackShouldFocus] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [levels, setLevels] = useState<Record<Channel, number>>({
    L: 0.02,
    R: 0.02,
  });
  const urlsRef = useRef<string[]>([]);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const decodedAudioRef = useRef<{ file: File; samples: Float32Array<ArrayBuffer> } | null>(null);
  const profileRequestRef = useRef(0);
  const userSelectedAudioRef = useRef(false);

  useEffect(() => () => urlsRef.current.forEach(URL.revokeObjectURL), []);

  useEffect(() => {
    const controller = new AbortController();
    const loadDemo = async () => {
      try {
        const [sourceResponse, stateResponse, tailResponse] = await Promise.all([
          fetch("/room-simulator/demo/echo-pulse.wav", { signal: controller.signal }),
          fetch("/room-simulator/demo/state.json", { signal: controller.signal }),
          fetch("/room-simulator/demo/tail-response.f32", { signal: controller.signal }),
        ]);
        if (!sourceResponse.ok || !stateResponse.ok || !tailResponse.ok)
          throw new Error("The built-in experiment could not be loaded");
        const [sourceBlob, demo, tailBuffer] = await Promise.all([
          sourceResponse.blob(),
          stateResponse.json() as Promise<DemoState>,
          tailResponse.arrayBuffer(),
        ]);
        if (controller.signal.aborted || userSelectedAudioRef.current) return;
        if (
          demo.version !== 3 ||
          demo.configuration.preset !== "u-corridor" ||
          demo.configuration.head.yaw !== DEFAULT_RECEIVERS.L.yaw
        ) {
          throw new Error("The built-in render does not match the current room preset");
        }
        const demoAudio = new File([sourceBlob], "Echo pulse · built-in demo.wav", {
          type: "audio/wav",
        });
        const tailPack = new Float32Array(tailBuffer);
        const stereoTail = tailPack.length === 96_000;
        const leftTail = stereoTail ? tailPack.slice(0, 48_000) : tailPack;
        const rightTail = stereoTail ? tailPack.slice(48_000) : tailPack;
        const simulation: Simulation = {
          early: new Float32Array(leftTail.length),
          tail: leftTail,
          combined: new Float32Array(leftTail.length),
          paths: demo.paths,
          sampledRays: demo.sampledRays,
          stats: demo.stats,
        };
        setAudio(demoAudio);
        setSimulations({ L: simulation, R: { ...simulation, tail: rightTail } });
        setPlayback({
          combinedUrl: "/room-simulator/demo/combined.wav",
          earlyUrl: "/room-simulator/demo/early.wav",
          tailUrl: "/room-simulator/demo/tail.wav",
          pathCount: demo.paths.length,
          diffractionCount: demo.paths.filter((path) => path.kind === "diffraction").length,
          captures: demo.stats.captures,
          rt60: `${demo.stats.rt60.toFixed(2)} s`,
          renderTime: "Precomputed",
          outputMode: "headphones",
        });
        setLevels({ L: 0.72, R: 0.7 });
        setPlaybackShouldFocus(false);
        setPlaybackCollapsed(false);
        setStatus("Demo ready · press play, move something, or add your own sound");
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(true);
        setStatus(
          `Demo unavailable · upload or record a sound${caught instanceof Error ? ` · ${caught.message}` : ""}`,
        );
      }
    };
    void loadDemo();
    return () => controller.abort();
  }, []);

  const invalidate = (message = "Ready to render") => {
    setSimulations(null);
    if (playback) setPlaybackStale(true);
    setError(false);
    setStatus(audio ? message : "Add audio to begin");
  };

  const decodedAudio = async (sampleRate: number) => {
    if (!audio) throw new Error("Add audio before running the experiment");
    if (decodedAudioRef.current?.file === audio) return decodedAudioRef.current.samples;
    const samples = await decodeMono(audio, sampleRate);
    decodedAudioRef.current = { file: audio, samples };
    return samples;
  };

  const updateDevice = (kind: "source" | Channel, point: [number, number]) => {
    if (kind === "source") setSource((current) => ({ ...current, x: point[0], y: point[1] }));
    else
      setReceivers((current) => ({
        ...current,
        [kind]: { ...current[kind], x: point[0], y: point[1] },
      }));
    const name =
      kind === "source" ? "Speaker" : outputMode === "headphones" ? "Head" : `Microphone ${kind}`;
    invalidate(`${name} at ${point[0].toFixed(1)}, ${point[1].toFixed(1)} metres · ready`);
  };

  const rotateDevice = (kind: "source" | Channel, point: [number, number]) => {
    const device = kind === "source" ? source : receivers[kind];
    const yaw = Math.round(
      ((Math.atan2(point[1] - device.y, point[0] - device.x) * 180) / Math.PI + 360) % 360,
    );
    if (kind === "source") setSource((current) => ({ ...current, yaw }));
    else
      setReceivers((current) => ({
        ...current,
        [kind]: { ...current[kind], yaw },
      }));
    const name =
      kind === "source" ? "Speaker" : outputMode === "headphones" ? "Head" : `Microphone ${kind}`;
    invalidate(`${name} direction ${yaw} degrees · ready`);
  };

  const toggleRecording = async () => {
    if (recorder?.state === "recording") {
      recorder.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const next = new MediaRecorder(stream);
      next.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      next.onstop = () => {
        const blob = new Blob(chunks, { type: next.mimeType || "audio/webm" });
        userSelectedAudioRef.current = true;
        setAudio(
          new File([blob], `room-recording-${Date.now()}.webm`, {
            type: blob.type,
          }),
        );
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        setRecorder(null);
        setSimulations(null);
        if (playback) setPlaybackStale(true);
        setStatus("Recording ready · run the experiment");
      };
      next.start();
      setRecorder(next);
      setRecording(true);
      setStatus("Recording · press stop when finished");
    } catch (caught) {
      setError(true);
      setStatus(
        `Microphone unavailable · ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    }
  };

  const renderPlaybackAudio = async (
    input: Float32Array<ArrayBuffer>,
    leftEarlyResponse: Float32Array<ArrayBuffer>,
    rightEarlyResponse: Float32Array<ArrayBuffer>,
    leftTailResponse: Float32Array<ArrayBuffer>,
    rightTailResponse: Float32Array<ArrayBuffer>,
    sampleRate: number,
  ) => {
    const combineResponses = (early: Float32Array<ArrayBuffer>, tail: Float32Array<ArrayBuffer>) =>
      Float32Array.from(early, (sample, index) => sample + tail[index]);
    const [leftCombined, rightCombined, leftEarly, rightEarly, leftTail, rightTail] =
      await Promise.all([
        convolve(input, combineResponses(leftEarlyResponse, leftTailResponse), sampleRate),
        convolve(input, combineResponses(rightEarlyResponse, rightTailResponse), sampleRate),
        convolve(input, leftEarlyResponse, sampleRate),
        convolve(input, rightEarlyResponse, sampleRate),
        convolve(input, leftTailResponse, sampleRate),
        convolve(input, rightTailResponse, sampleRate),
      ]);
    let peak = 1e-9;
    leftCombined.forEach((sample) => {
      peak = Math.max(peak, Math.abs(sample));
    });
    rightCombined.forEach((sample) => {
      peak = Math.max(peak, Math.abs(sample));
    });
    const gain = 0.891250938 / peak;
    const normalize = (samples: Float32Array<ArrayBuffer>) =>
      Float32Array.from(samples, (sample) => sample * gain);
    const combinedL = normalize(leftCombined);
    const combinedR = normalize(rightCombined);
    urlsRef.current.forEach(URL.revokeObjectURL);
    const urls = [
      audioUrl(combinedL, combinedR, sampleRate),
      audioUrl(normalize(leftEarly), normalize(rightEarly), sampleRate),
      audioUrl(normalize(leftTail), normalize(rightTail), sampleRate),
    ];
    urlsRef.current = urls;
    const meter = (samples: Float32Array<ArrayBuffer>) => {
      let channelPeak = 0;
      samples.forEach((sample) => {
        channelPeak = Math.max(channelPeak, Math.abs(sample));
      });
      const db = 20 * Math.log10(Math.max(channelPeak, 1e-9));
      return Math.max(0.02, Math.min(1, (db + 60) / 60));
    };
    setLevels({ L: meter(combinedL), R: meter(combinedR) });
    return { urls, gain };
  };

  const runExperiment = async () => {
    if (!audio || rendering) return;
    setRendering(true);
    setError(false);
    const started = performance.now();
    const sampleRate = 48_000;
    try {
      setStatus("Decoding audio on this device");
      const input = await decodedAudio(sampleRate);
      const absorption =
        preset === "echo-hall" ? ABSORPTION.map((value) => value * 0.35) : ABSORPTION;
      const shared = {
        preset,
        width: 8,
        depth: 8,
        height: 2.8,
        armWidth: 3,
        baseDepth: 3,
        source: [source.x, source.y, source.z] satisfies Vec3,
        alpha: absorption,
        scattering: SCATTERING,
        sourcePattern,
        sourceYaw: source.yaw,
        microphonePattern: outputMode === "headphones" ? "omni" : microphonePattern,
        order: 3,
        sampleRate,
        durationSeconds: 1,
        rayCount,
        receiverRadius: 0.2,
        seed: 20260820,
      };
      let leftSimulation: Simulation;
      let rightSimulation: Simulation;
      let leftEarlyResponse: Float32Array<ArrayBuffer>;
      let rightEarlyResponse: Float32Array<ArrayBuffer>;
      let leftTailResponse: Float32Array<ArrayBuffer>;
      let rightTailResponse: Float32Array<ArrayBuffer>;

      if (outputMode === "headphones") {
        const head = receivers.L;
        const ears = headphoneEarPositions(head);
        const [headSimulation, leftEarSimulation, rightEarSimulation] = await Promise.all([
          runWorker(
            {
              ...shared,
              channel: "HEAD",
              outputMode,
              hrtfProfile,
              microphone: [head.x, head.y, head.z],
              microphoneYaw: head.yaw,
            },
            (message) => setStatus(message),
          ),
          ...(["L", "R"] as const).map((channel) =>
            runWorker(
              {
                ...shared,
                channel: `EAR ${channel}`,
                outputMode: "microphones",
                microphone: ears[channel],
                microphoneYaw: head.yaw,
              },
              (message) => setStatus(message),
            ),
          ),
        ]);
        if (!headSimulation.binauralEarly)
          throw new Error("The headphone response was not generated");
        leftSimulation = {
          ...headSimulation,
          tail: leftEarSimulation.tail,
          stats: leftEarSimulation.stats,
        };
        rightSimulation = {
          ...headSimulation,
          tail: rightEarSimulation.tail,
          stats: rightEarSimulation.stats,
        };
        leftEarlyResponse = headSimulation.binauralEarly.left;
        rightEarlyResponse = headSimulation.binauralEarly.right;
        leftTailResponse = leftEarSimulation.tail;
        rightTailResponse = rightEarSimulation.tail;
      } else {
        [leftSimulation, rightSimulation] = await Promise.all(
          (
            [
              ["L", receivers.L],
              ["R", receivers.R],
            ] as const
          ).map(([channel, microphone]) =>
            runWorker(
              {
                ...shared,
                channel: `MIC ${channel}`,
                outputMode,
                microphone: [microphone.x, microphone.y, microphone.z],
                microphoneYaw: microphone.yaw,
              },
              (message) => setStatus(message),
            ),
          ),
        );
        leftEarlyResponse = leftSimulation.early;
        rightEarlyResponse = rightSimulation.early;
        leftTailResponse = leftSimulation.tail;
        rightTailResponse = rightSimulation.tail;
      }
      setSimulations({ L: leftSimulation, R: rightSimulation });
      setStatus("Applying the room to the recording");
      const { urls, gain } = await renderPlaybackAudio(
        input,
        leftEarlyResponse,
        rightEarlyResponse,
        leftTailResponse,
        rightTailResponse,
        sampleRate,
      );
      const paths =
        outputMode === "headphones"
          ? leftSimulation.paths
          : [...leftSimulation.paths, ...rightSimulation.paths];
      setPlayback({
        combinedUrl: urls[0],
        earlyUrl: urls[1],
        tailUrl: urls[2],
        pathCount: paths.length,
        diffractionCount: paths.filter((path) => path.kind === "diffraction").length,
        captures:
          outputMode === "headphones"
            ? leftSimulation.stats.captures + rightSimulation.stats.captures
            : leftSimulation.stats.captures + rightSimulation.stats.captures,
        rt60: `${(outputMode === "headphones"
          ? (leftSimulation.stats.rt60 + rightSimulation.stats.rt60) / 2
          : (leftSimulation.stats.rt60 + rightSimulation.stats.rt60) / 2
        ).toFixed(2)} s`,
        renderTime: `${((performance.now() - started) / 1000).toFixed(1)} s`,
        outputMode,
      });
      setPlaybackStale(false);
      setPlaybackShouldFocus(true);
      setPlaybackCollapsed(false);
      setStatus(`Complete · listening gain ${(20 * Math.log10(gain)).toFixed(1)} dB`);
    } catch (caught) {
      setError(true);
      setStatus(`Could not render · ${caught instanceof Error ? caught.message : String(caught)}`);
    } finally {
      setRendering(false);
    }
  };

  const applyHeadProfile = async (nextProfile: string) => {
    setHrtfProfile(nextProfile);
    const cached = simulations?.L;
    const cachedRight = simulations?.R;
    if (!audio || !cached || !cachedRight || outputMode !== "headphones" || rendering) {
      invalidate("Head model changed · ready to render");
      return;
    }
    const request = ++profileRequestRef.current;
    const started = performance.now();
    const sampleRate = 48_000;
    setRendering(true);
    setError(false);
    setStatus("Changing the head model · room paths are already cached");
    try {
      const head = receivers.L;
      const [input, binauralEarly] = await Promise.all([
        decodedAudio(sampleRate),
        runHeadProfileWorker(
          {
            paths: cached.paths,
            hrtfProfile: nextProfile,
            microphone: [head.x, head.y, head.z],
            microphoneYaw: head.yaw,
            sampleRate,
            durationSeconds: 1,
          },
          (message) => {
            if (profileRequestRef.current === request) setStatus(message);
          },
        ),
      ]);
      if (profileRequestRef.current !== request) return;
      const { urls, gain } = await renderPlaybackAudio(
        input,
        binauralEarly.left,
        binauralEarly.right,
        cached.tail,
        cachedRight.tail,
        sampleRate,
      );
      if (profileRequestRef.current !== request) return;
      setSimulations({
        L: { ...cached, binauralEarly },
        R: { ...cachedRight, binauralEarly },
      });
      setPlayback((current) =>
        current
          ? {
              ...current,
              combinedUrl: urls[0],
              earlyUrl: urls[1],
              tailUrl: urls[2],
              renderTime: `${((performance.now() - started) / 1000).toFixed(1)} s`,
            }
          : current,
      );
      setPlaybackStale(false);
      setPlaybackCollapsed(false);
      setStatus(
        `Head model applied from cached paths · listening gain ${(20 * Math.log10(gain)).toFixed(1)} dB`,
      );
    } catch (caught) {
      if (profileRequestRef.current !== request) return;
      setError(true);
      setStatus(
        `Could not apply head model · ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    } finally {
      if (profileRequestRef.current === request) setRendering(false);
    }
  };

  return (
    <div id="room-simulator-root" {...stylex.props(styles.app)}>
      <div {...stylex.props(styles.stageGrid)}>
        <SourcePanel
          source={source}
          pattern={sourcePattern}
          audio={audio}
          recording={recording}
          onSource={(next) => {
            setSource(next);
            invalidate();
          }}
          onPattern={(next) => {
            setSourcePattern(next);
            invalidate();
          }}
          onFile={(file) => {
            userSelectedAudioRef.current = Boolean(file);
            setAudio(file);
            setSimulations(null);
            if (playback) setPlaybackStale(true);
            setError(false);
            setStatus(file ? "Audio ready · run the experiment" : "Add audio to begin");
          }}
          onRecord={toggleRecording}
          transport={
            <ExperimentTransport
              preset={preset}
              onPreset={(next) => {
                const defaults = defaultDevices(next);
                setPreset(next);
                setSource(defaults.source);
                setReceivers(defaults.receivers);
                setActiveReceiver("L");
                invalidate("Room changed · ready to render");
              }}
              rayCount={rayCount}
              onRayCount={(next) => {
                setRayCount(next);
                invalidate("Quality changed · ready to render");
              }}
              status={status}
              error={error}
              audioReady={Boolean(audio)}
              rendering={rendering}
              playbackAvailable={Boolean(playback && playbackCollapsed)}
              playbackStale={playbackStale}
              onResetPositions={() => {
                const defaults = defaultDevices(preset);
                setSource(defaults.source);
                setReceivers(defaults.receivers);
                setActiveReceiver("L");
                invalidate("Positions reset · ready to render");
              }}
              onOpenPlayback={() => {
                setPlaybackShouldFocus(true);
                setPlaybackCollapsed(false);
              }}
              onRun={runExperiment}
              runButtonRef={runButtonRef}
            />
          }
        />
        <ReceiverPanel
          receivers={receivers}
          active={activeReceiver}
          pattern={microphonePattern}
          levels={levels}
          outputMode={outputMode}
          hrtfProfile={hrtfProfile}
          rendering={rendering}
          onActive={setActiveReceiver}
          onReceiver={(channel, next) => {
            setReceivers((current) => ({ ...current, [channel]: next }));
            invalidate();
          }}
          onPattern={(next) => {
            setMicrophonePattern(next);
            invalidate();
          }}
          onOutputMode={(next) => {
            setOutputMode(next);
            setActiveReceiver("L");
            invalidate(
              next === "headphones"
                ? "Headphones selected · ready to render"
                : "Stereo microphones selected · ready to render",
            );
          }}
          onHrtfProfile={(next) => {
            void applyHeadProfile(next);
          }}
          onHelp={() =>
            (
              document.getElementById("room-simulator-help") as HTMLDialogElement | null
            )?.showModal()
          }
        />
        <RoomStage
          preset={preset}
          source={source}
          receivers={receivers}
          simulations={simulations}
          outputMode={outputMode}
          activeReceiver={activeReceiver}
          onSelect={(kind) => {
            if (kind !== "source") setActiveReceiver(kind);
          }}
          onMove={updateDevice}
          onRotate={rotateDevice}
        />
      </div>

      {playback && !playbackCollapsed && (
        <PlaybackDrawer
          result={playback}
          stale={playbackStale}
          loop={loopPlayback}
          focusOnOpen={playbackShouldFocus}
          onLoop={() => setLoopPlayback((current) => !current)}
          onClose={() => {
            setPlaybackCollapsed(true);
            requestAnimationFrame(() => runButtonRef.current?.focus());
          }}
        />
      )}
    </div>
  );
}
