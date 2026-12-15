import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet, Text, View, TouchableOpacity,
  Dimensions, PanResponder, SafeAreaView, Animated, Easing,
} from 'react-native';
import Svg, { Line, Circle, Path, Polygon } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAudioPlayer } from 'expo-audio';

const ROWS = 6;
const COLS = 5;
const { width: SCREEN_WIDTH } = Dimensions.get('window');
const BOARD_PADDING = 14;
const CELL_GAP = 10;
const BOARD_WIDTH = Math.min(SCREEN_WIDTH - 36, 396);
const CELL_SIZE = (BOARD_WIDTH - BOARD_PADDING * 2 - CELL_GAP * (COLS - 1)) / COLS;
const BOARD_HEIGHT = BOARD_PADDING * 2 + CELL_SIZE * ROWS + CELL_GAP * (ROWS - 1);
const BEST_SCORE_KEY = '@TimeBoom2248_best_v4';

type Cell = { id: string; value: number; bombTimer: number | null; isRock: boolean };
type Coord = { r: number; c: number };
type FloatingText = { id: string; x: number; y: number; text: string; color: string };

const TILE_THEME: Record<number, { face: string; lip: string; text: string; accent: string }> = {
  2:    { face: '#38BDF8', lip: '#0284C7', text: '#082F49', accent: '#7DD3FC' },
  4:    { face: '#34D399', lip: '#059669', text: '#064E3B', accent: '#6EE7B7' },
  8:    { face: '#FBBF24', lip: '#D97706', text: '#451A03', accent: '#FDE68A' },
  16:   { face: '#FB7185', lip: '#E11D48', text: '#FFFFFF', accent: '#FDA4AF' },
  32:   { face: '#A78BFA', lip: '#7C3AED', text: '#FFFFFF', accent: '#DDD6FE' },
  64:   { face: '#F472B6', lip: '#DB2777', text: '#FFFFFF', accent: '#FBCFE8' },
  128:  { face: '#2DD4BF', lip: '#0D9488', text: '#042F2E', accent: '#99F6E4' },
  256:  { face: '#FB923C', lip: '#EA580C', text: '#FFFFFF', accent: '#FED7AA' },
  512:  { face: '#60A5FA', lip: '#2563EB', text: '#FFFFFF', accent: '#BFDBFE' },
  1024: { face: '#E879F9', lip: '#C026D3', text: '#FFFFFF', accent: '#F5D0FE' },
  2048: { face: '#FDE047', lip: '#CA8A04', text: '#422006', accent: '#FEF08A' },
};

const getTileTheme = (val: number) =>
  TILE_THEME[val] || { face: '#818CF8', lip: '#4F46E5', text: '#FFFFFF', accent: '#C7D2FE' };

const randomInitialValue = () => [2, 2, 2, 4, 4, 8][Math.floor(Math.random() * 6)];
const nextPowerOfTwo = (sum: number) => { let p = 2; while (p < sum) p *= 2; return p; };

const buildToneWavUri = (freq: number, durationSec: number, waveType: 'sine' | 'noise' = 'sine') => {
  const sampleRate = 16000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const bytes = new Uint8Array(44 + numSamples);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i); };
  const write32 = (off: number, v: number) => { bytes[off] = v & 255; bytes[off + 1] = (v >> 8) & 255; bytes[off + 2] = (v >> 16) & 255; bytes[off + 3] = (v >> 24) & 255; };
  const write16 = (off: number, v: number) => { bytes[off] = v & 255; bytes[off + 1] = (v >> 8) & 255; };

  writeStr(0, 'RIFF'); write32(4, 36 + numSamples); writeStr(8, 'WAVEfmt ');
  write32(16, 16); write16(20, 1); write16(22, 1); write32(24, sampleRate);
  write32(28, sampleRate); write16(32, 1); write16(34, 8); writeStr(36, 'data'); write32(40, numSamples);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.pow(1 - i / numSamples, 1.8);
    const sig = waveType === 'noise'
      ? (Math.random() * 2 - 1) * Math.sin(2 * Math.PI * 95 * t)
      : Math.sin(2 * Math.PI * freq * t);
    bytes[44 + i] = Math.max(0, Math.min(255, Math.floor(128 + sig * env * 95)));
  }

  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let b64 = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    b64 += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (i + 1 < bytes.length ? chars[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? chars[n & 63] : '=');
  }
  return `data:audio/wav;base64,${b64}`;
};

const SCALE_NOTES = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5];

const RockIcon = () => (
  <Svg width={CELL_SIZE * 0.56} height={CELL_SIZE * 0.56} viewBox="0 0 40 40">
    <Polygon points="12,5 28,5 36,15 33,32 20,36 7,31 4,15" fill="#475569" />
    <Polygon points="12,5 28,5 23,17 12,15" fill="#64748B" />
    <Path d="M14 13 L20 20 L16 27 M20 20 L28 22" stroke="#1E293B" strokeWidth="2.2" strokeLinecap="round" fill="none" />
  </Svg>
);
export default function App() {
  const [grid, setGrid] = useState<Cell[][]>([]);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [turnCount, setTurnCount] = useState(0);
  const [comboStreak, setComboStreak] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [path, setPath] = useState<Coord[]>([]);
  const [fingerPos, setFingerPos] = useState<{ x: number; y: number } | null>(null);
  const [isGameOver, setIsGameOver] = useState(false);
  const [gameOverReason, setGameOverReason] = useState<"bomb" | "nomoves" | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ text: string; color: string } | null>(null);
  const [floaters, setFloaters] = useState<FloatingText[]>([]);

  const boardRef = useRef<View>(null);
  const boardOrigin = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const gridRef = useRef<Cell[][]>([]);
  const pathRef = useRef<Coord[]>([]);
  const turnRef = useRef(0);
  const gamesPlayedRef = useRef(0);
  const gamesPlayedRef = useRef(0);
  const scoreRef = useRef(0);
  const bestScoreRef = useRef(0);
  const lastMergeTimeRef = useRef(0);
  const comboRef = useRef(0);
  const soundOnRef = useRef(true);

  const popAnim = useRef(new Animated.Value(1)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    
    AsyncStorage.getItem(BEST_SCORE_KEY).then((s) => {
      if (s) { const p = parseInt(s, 10); setBestScore(p); bestScoreRef.current = p; }
    }).catch(() => {});
    initGame();
  }, []);

  const playSfx = async (type: 'step' | 'merge' | 'boom', stepIndex = 0) => {
    if (!soundOnRef.current) return;
    try {
      const uri = type === 'boom'
        ? buildToneWavUri(110, 0.28, 'noise')
        : type === 'merge'
        ? buildToneWavUri(1046.5, 0.16, 'sine')
        : buildToneWavUri(SCALE_NOTES[Math.min(stepIndex, SCALE_NOTES.length - 1)], 0.08, 'sine');
      const player = createAudioPlayer({ uri });
      player.volume = 0.65;
      player.play();
      setTimeout(() => { try { player.remove(); } catch {} }, 600);
    } catch {}
  };

  const triggerPop = () => {
    popAnim.setValue(0.9);
    Animated.spring(popAnim, { toValue: 1, friction: 4, tension: 220, useNativeDriver: true }).start();
  };

  const triggerShake = () => {
    shakeAnim.setValue(0);
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 6, duration: 40, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -6, duration: 40, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 40, useNativeDriver: true }),
    ]).start();
  };

  const addFloater = (x: number, y: number, text: string, color: string) => {
    const id = `${Date.now()}-${Math.random()}`;
    setFloaters((prev) => [...prev, { id, x, y, text, color }]);
    setTimeout(() => setFloaters((prev) => prev.filter((f) => f.id !== id)), 900);
  };

  const showBanner = (text: string, color: string) => {
    setStatusBanner({ text, color });
    setTimeout(() => setStatusBanner((prev) => (prev?.text === text ? null : prev)), 1600);
  };

  const saveBestScore = (newScore: number) => {
    if (newScore > bestScoreRef.current) {
      bestScoreRef.current = newScore;
      setBestScore(newScore);
      AsyncStorage.setItem(BEST_SCORE_KEY, String(newScore)).catch(() => {});
    }
  };

  const initGame = () => {
    const newGrid: Cell[][] = Array.from({ length: ROWS }, (_, r) =>
      Array.from({ length: COLS }, (_, c) => ({
        id: `${r}-${c}-${Math.random()}`, value: randomInitialValue(), bombTimer: null, isRock: false,
      }))
    );
    gridRef.current = newGrid; pathRef.current = []; turnRef.current = 0; scoreRef.current = 0; comboRef.current = 0;
    setGrid(newGrid); setPath([]); setFingerPos(null); setTurnCount(0); setScore(0); setComboStreak(0); setIsGameOver(false); setGameOverReason(null); setStatusBanner(null);
  };

  const isAdjacent = (a: Coord, b: Coord) =>
    Math.abs(a.r - b.r) <= 1 && Math.abs(a.c - b.c) <= 1 && !(a.r === b.r && a.c === b.c);

  const hasValidMoves = (board: Cell[][]) => {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (board[r][c].isRock) continue;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && !board[nr][nc].isRock && board[nr][nc].value === board[r][c].value) return true;
      }
    }
    return false;
  };

  const getCellFromLocal = (lx: number, ly: number): Coord | null => {
    const innerX = lx - BOARD_PADDING;
    const innerY = ly - BOARD_PADDING;
    const stride = CELL_SIZE + CELL_GAP;
    const c = Math.floor(innerX / stride);
    const r = Math.floor(innerY / stride);
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    const dist = Math.hypot(innerX - (c * stride + CELL_SIZE / 2), innerY - (r * stride + CELL_SIZE / 2));
    return dist <= CELL_SIZE * 0.64 ? { r, c } : null;
  };

  const processDrag = (pageX: number, pageY: number) => {
    const lx = pageX - boardOrigin.current.x;
    const ly = pageY - boardOrigin.current.y;
    setFingerPos({ x: Math.max(8, Math.min(BOARD_WIDTH - 8, lx)), y: Math.max(8, Math.min(BOARD_HEIGHT - 8, ly)) });

    const coord = getCellFromLocal(lx, ly);
    if (!coord) return;
    const board = gridRef.current;
    const cell = board[coord.r]?.[coord.c];
    if (!cell || cell.isRock) return;

    const cur = pathRef.current;
    if (cur.length === 0) {
      pathRef.current = [coord]; setPath([coord]); triggerPop();
      Haptics.selectionAsync(); playSfx('step', 0); return;
    }
    if (cur.length >= 2 && cur[cur.length - 2].r === coord.r && cur[cur.length - 2].c === coord.c) {
      const trimmed = cur.slice(0, -1); pathRef.current = trimmed; setPath(trimmed);
      Haptics.selectionAsync(); playSfx('step', trimmed.length - 1); return;
    }
    if (cur.some((p) => p.r === coord.r && p.c === coord.c)) return;
    const last = cur[cur.length - 1];
    if (!isAdjacent(last, coord)) return;

    const lastVal = board[last.r][last.c].value;
    const ok = cur.length === 1 ? cell.value === lastVal : (cell.value === lastVal || cell.value === lastVal * 2);
    if (ok) {
      const upd = [...cur, coord]; pathRef.current = upd; setPath(upd); triggerPop();
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      playSfx('step', upd.length - 1);
    }
  };

  const getCellCenter = (r: number, c: number) => ({
    x: BOARD_PADDING + c * (CELL_SIZE + CELL_GAP) + CELL_SIZE / 2,
    y: BOARD_PADDING + r * (CELL_SIZE + CELL_GAP) + CELL_SIZE / 2,
  });

  const finishDrag = () => {
    const cur = pathRef.current;
    pathRef.current = []; setPath([]); setFingerPos(null);
    if (cur.length < 2) return;

    const now = Date.now();
    const isQuickCombo = now - lastMergeTimeRef.current <= 3500;
    lastMergeTimeRef.current = now;
    const nextCombo = isQuickCombo ? comboRef.current + 1 : 1;
    comboRef.current = nextCombo;
    setComboStreak(nextCombo);

    const board = gridRef.current.map((row) => row.map((c) => ({ ...c })));
    const target = cur[cur.length - 1];
    let sum = 0, bombDefused = false;
    cur.forEach(({ r, c }) => { sum += board[r][c].value; if (board[r][c].bombTimer !== null) bombDefused = true; });
    const mergedValue = nextPowerOfTwo(sum);
    let gained = mergedValue * cur.length * nextCombo;

    const center = getCellCenter(target.r, target.c);
    const theme = getTileTheme(mergedValue);

    const nb: (Cell | null)[][] = board.map((row) => row.map((c) => ({ ...c })));
    cur.forEach(({ r, c }) => { nb[r][c] = null; });
    nb[target.r][target.c] = { id: `${target.r}-${target.c}-${Date.now()}`, value: mergedValue, bombTimer: null, isRock: false };

    if (bombDefused) {
      let bonus = 0;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = target.r + dr, nc = target.c + dc;
        if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && nb[nr][nc]) { bonus += (nb[nr][nc]?.value || 4) * 2; nb[nr][nc] = null; }
      }
      gained += bonus + 150;
      triggerShake(); playSfx('boom');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showBanner(`BOMB CLEAR! +${gained}`, '#FB7185');
      addFloater(center.x, center.y, `BOOM +${gained}`, '#FB7185');
    } else {
      playSfx('merge');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      addFloater(center.x, center.y, `+${gained}`, theme.face);
      if (nextCombo >= 2) showBanner(`${nextCombo}x SPEED COMBO!`, '#FBBF24');
      else if (cur.length >= 4) showBanner(`${cur.length} CHAIN LINK!`, '#38BDF8');
    }

    const nextTurn = turnRef.current + 1;
    turnRef.current = nextTurn; setTurnCount(nextTurn);

    let bombExploded = false;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const cell = nb[r][c];
      if (cell && cell.bombTimer !== null) {
        if (cell.bombTimer <= 1) {
          cell.bombTimer = 0;
          bombExploded = true;
        } else cell.bombTimer -= 1;
      }
    }

    for (let c = 0; c < COLS; c++) {
      const col: Cell[] = [];
      for (let r = ROWS - 1; r >= 0; r--) if (nb[r][c] !== null) col.push(nb[r][c] as Cell);
      for (let r = ROWS - 1; r >= 0; r--) {
        const idx = ROWS - 1 - r;
        nb[r][c] = idx < col.length ? col[idx] : { id: `new-${r}-${c}-${Math.random()}`, value: randomInitialValue(), bombTimer: null, isRock: false };
      }
    }

    const finalBoard = nb as Cell[][];
    if (nextTurn % 6 === 0) {
      const cand: Coord[] = [];
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (!finalBoard[r][c].isRock && finalBoard[r][c].bombTimer === null) cand.push({ r, c });
      if (cand.length > 0) { const pick = cand[Math.floor(Math.random() * cand.length)]; finalBoard[pick.r][pick.c].bombTimer = 3; }
    }

    const updScore = scoreRef.current + gained;
    scoreRef.current = updScore; setScore(updScore); saveBestScore(updScore);
    gridRef.current = finalBoard; setGrid(finalBoard);
    if (bombExploded) {
      triggerShake(); playSfx('boom');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setGameOverReason('bomb');
      setIsGameOver(true);
    } else if (!hasValidMoves(finalBoard)) {
      setGameOverReason('nomoves');
      setIsGameOver(true);
    }
  };

  const handleAdDefuseAndRevive = () => {
    const defused = gridRef.current.map((row) =>
      row.map((c) => (c.bombTimer !== null || c.isRock ? { ...c, bombTimer: null, isRock: false } : c))
    );
    gridRef.current = defused;
    setGrid(defused);
    setIsGameOver(false);
    setGameOverReason(null);
    playSfx('merge');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showBanner('ALL BOMBS DEFUSED! CONTINUE', '#34D399');
  };

  const toggleSound = () => {
    const next = !soundOnRef.current;
    soundOnRef.current = next;
    setSoundOn(next);
    if (next) playSfx('step', 4);
  };

  const panResponder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: () => true,
    onMoveShouldSetPanResponderCapture: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const { pageX, pageY } = e.nativeEvent;
      boardRef.current?.measureInWindow((x, y) => { boardOrigin.current = { x, y }; processDrag(pageX, pageY); });
    },
    onPanResponderMove: (e) => processDrag(e.nativeEvent.pageX, e.nativeEvent.pageY),
    onPanResponderRelease: () => finishDrag(),
    onPanResponderTerminate: () => finishDrag(),
  })).current;

  const activeBombCount = grid.flat().filter((c) => c.bombTimer !== null).length;
  const previewValue = path.length >= 2 ? nextPowerOfTwo(path.reduce((a, p) => a + (grid[p.r]?.[p.c]?.value || 0), 0)) : null;
  const activeColor = previewValue ? getTileTheme(previewValue).face : (path.length === 1 ? getTileTheme(grid[path[0].r]?.[path[0].c]?.value || 2).face : '#38BDF8');

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.brandSub}>ARCADE PUZZLE</Text>
          <Text style={styles.brandTitle}>TIMEBOOM <Text style={{ color: '#38BDF8' }}>2248</Text></Text>
        </View>
        <View style={styles.topControls}>
          <TouchableOpacity style={styles.iconPill} onPress={toggleSound}>
            <Text style={styles.iconPillText}>{soundOn ? 'SFX ON' : 'MUTE'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconPill} onPress={initGame}>
            <Text style={styles.iconPillText}>RESET</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.hudRow}>
        <View style={styles.hudStat}>
          <Text style={styles.hudLabel}>SCORE</Text>
          <Text style={styles.hudNumber}>{score.toLocaleString()}</Text>
        </View>
        <View style={styles.hudDivider} />
        <View style={styles.hudStat}>
          <Text style={styles.hudLabel}>BEST</Text>
          <Text style={[styles.hudNumber, { color: '#FBBF24' }]}>{bestScore.toLocaleString()}</Text>
        </View>
        <View style={styles.hudDivider} />
        <View style={styles.hudStat}>
          <Text style={styles.hudLabel}>BOMB IN</Text>
          <Text style={[styles.hudNumber, { color: (6 - (turnCount % 6)) === 1 ? '#FB7185' : '#34D399' }]}>
            {6 - (turnCount % 6)}T
          </Text>
        </View>
      </View>

      <View style={styles.statusSlot}>
        {previewValue ? (
          <View style={[styles.pillBadge, { backgroundColor: getTileTheme(previewValue).face }]}>
            <Text style={[styles.pillText, { color: getTileTheme(previewValue).text }]}>
              MERGE → {previewValue} {comboStreak >= 1 ? `(×${comboStreak + 1})` : ''}
            </Text>
          </View>
        ) : statusBanner ? (
          <View style={[styles.pillBadge, { backgroundColor: statusBanner.color }]}>
            <Text style={styles.pillText}>{statusBanner.text}</Text>
          </View>
        ) : (
          <Text style={styles.subtleGuide}>
            {comboStreak >= 2 ? `🔥 ${comboStreak}x COMBO ACTIVE` : 'SWIPE TILES TO MERGE'}
          </Text>
        )}
      </View>

      <Animated.View ref={boardRef} style={[styles.board, { transform: [{ translateX: shakeAnim }] }]} {...panResponder.panHandlers}>
        <Svg style={styles.svgLayer} pointerEvents="none">
          {path.map((coord, idx) => {
            if (idx === 0) return null;
            const p1 = getCellCenter(path[idx - 1].r, path[idx - 1].c);
            const p2 = getCellCenter(coord.r, coord.c);
            return (
              <React.Fragment key={`seg-${idx}`}>
                <Line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={activeColor} strokeWidth={16} strokeLinecap="round" opacity={0.3} />
                <Line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#FFFFFF" strokeWidth={5} strokeLinecap="round" />
              </React.Fragment>
            );
          })}
          {path.length > 0 && fingerPos && (
            <>
              <Line
                x1={getCellCenter(path[path.length - 1].r, path[path.length - 1].c).x}
                y1={getCellCenter(path[path.length - 1].r, path[path.length - 1].c).y}
                x2={fingerPos.x} y2={fingerPos.y}
                stroke={activeColor} strokeWidth={12} strokeLinecap="round" opacity={0.3}
              />
              <Line
                x1={getCellCenter(path[path.length - 1].r, path[path.length - 1].c).x}
                y1={getCellCenter(path[path.length - 1].r, path[path.length - 1].c).y}
                x2={fingerPos.x} y2={fingerPos.y}
                stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round"
              />
              <Circle cx={fingerPos.x} cy={fingerPos.y} r={8} fill="#FFFFFF" />
            </>
          )}
        </Svg>

        {floaters.map((f) => (
          <View key={f.id} pointerEvents="none" style={[styles.floaterWrap, { left: f.x - 45, top: f.y - 24 }]}>
            <Text style={[styles.floaterText, { color: f.color }]}>{f.text}</Text>
          </View>
        ))}

        {grid.map((row, r) => (
          <View key={`r-${r}`} style={styles.row}>
            {row.map((cell, c) => {
              const selIdx = path.findIndex((p) => p.r === r && p.c === c);
              const sel = selIdx !== -1;
              const isLast = selIdx === path.length - 1;
              const theme = getTileTheme(cell.value);
              return (
                <Animated.View
                  key={cell.id}
                  style={[
                    styles.tileLip,
                    {
                      backgroundColor: cell.isRock ? '#1E293B' : theme.lip,
                      transform: [{ scale: isLast ? popAnim : sel ? 1.07 : 1 }],
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.tileFace,
                      {
                        backgroundColor: cell.isRock ? '#334155' : theme.face,
                        borderColor: cell.bombTimer !== null ? '#EF4444' : sel ? '#FFFFFF' : 'transparent',
                        borderWidth: cell.bombTimer !== null || sel ? 2.5 : 0,
                      },
                    ]}
                  >
                    {cell.isRock ? (
                      <RockIcon />
                    ) : (
                      <Text style={[styles.tileText, { color: theme.text, fontSize: cell.value >= 1024 ? 16 : cell.value >= 128 ? 19 : 23 }]}>
                        {cell.value}
                      </Text>
                    )}
                  </View>
                  {cell.bombTimer !== null && (
                    <View style={styles.bombPill}>
                      <Text style={styles.bombPillText}>{cell.bombTimer}</Text>
                    </View>
                  )}
                </Animated.View>
              );
            })}
          </View>
        ))}

        {isGameOver && (
          <View style={styles.overlay}>
            <Text style={[styles.overTitle, gameOverReason === 'bomb' && { color: '#FB7185' }]}>
              {gameOverReason === 'bomb' ? 'BOMB EXPLODED!' : 'NO MOVES LEFT'}
            </Text>
            <Text style={styles.overScore}>{score.toLocaleString()} PTS</Text>
            <TouchableOpacity style={styles.primaryAction} onPress={handleAdDefuseAndRevive}>
              <Text style={styles.primaryActionText}>
                {gameOverReason === 'bomb' ? 'DEFUSE BOMB & CONTINUE • WATCH AD' : 'SHUFFLE & REVIVE • WATCH AD'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryAction} onPress={handlePlayAgainWithInterstitial}>
              <Text style={styles.secondaryActionText}>PLAY AGAIN</Text>
            </TouchableOpacity>
          </View>
        )}
      </Animated.View>

      <TouchableOpacity
        style={[styles.bottomPowerBtn, activeBombCount === 0 && styles.bottomPowerBtnOff]}
        onPress={handleAdDefuseAndRevive}
      >
        <Text style={[styles.bottomPowerText, activeBombCount === 0 && { color: '#475569' }]}>
          DEFUSE ALL BOMBS ({activeBombCount})  •  WATCH AD
        </Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0F19', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 },
  topBar: { width: BOARD_WIDTH, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  brandSub: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  brandTitle: { color: '#F8FAFC', fontSize: 22, fontWeight: '900', letterSpacing: 0.5 },
  topControls: { flexDirection: 'row', gap: 8 },
  iconPill: { backgroundColor: '#151C2C', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20 },
  iconPillText: { color: '#94A3B8', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  hudRow: { width: BOARD_WIDTH, flexDirection: 'row', backgroundColor: '#131A2A', borderRadius: 18, paddingVertical: 12, alignItems: 'center' },
  hudStat: { flex: 1, alignItems: 'center' },
  hudDivider: { width: 1, height: 24, backgroundColor: '#1E293B' },
  hudLabel: { color: '#64748B', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  hudNumber: { color: '#F8FAFC', fontSize: 19, fontWeight: '900', marginTop: 2 },
  statusSlot: { height: 32, justifyContent: 'center', alignItems: 'center' },
  subtleGuide: { color: '#475569', fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  pillBadge: { paddingHorizontal: 16, paddingVertical: 5, borderRadius: 20 },
  pillText: { color: '#0B0F19', fontSize: 12, fontWeight: '900', letterSpacing: 0.5 },
  board: { width: BOARD_WIDTH, height: BOARD_HEIGHT, backgroundColor: '#131A2A', borderRadius: 26, padding: BOARD_PADDING, justifyContent: 'space-between', position: 'relative' },
  svgLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 15 },
  floaterWrap: { position: 'absolute', width: 90, alignItems: 'center', zIndex: 25 },
  floaterText: { fontSize: 16, fontWeight: '900', textShadowColor: 'rgba(0,0,0,0.75)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', zIndex: 5 },
  tileLip: { width: CELL_SIZE, height: CELL_SIZE, borderRadius: 18, paddingBottom: 4 },
  tileFace: { flex: 1, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  tileText: { fontWeight: '900', letterSpacing: -0.5 },
  bombPill: { position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: '#EF4444', borderWidth: 2, borderColor: '#0B0F19', justifyContent: 'center', alignItems: 'center', zIndex: 20 },
  bombPillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(11, 15, 25, 0.94)', borderRadius: 26, justifyContent: 'center', alignItems: 'center', padding: 24, zIndex: 30 },
  overTitle: { color: '#F8FAFC', fontSize: 30, fontWeight: '900', letterSpacing: 2 },
  overScore: { color: '#38BDF8', fontSize: 18, fontWeight: '800', marginTop: 6, marginBottom: 26 },
  primaryAction: { backgroundColor: '#FBBF24', paddingVertical: 15, borderRadius: 16, width: '100%', alignItems: 'center', marginBottom: 12 },
  primaryActionText: { color: '#0B0F19', fontWeight: '900', fontSize: 13, letterSpacing: 0.5 },
  secondaryAction: { backgroundColor: '#1E293B', paddingVertical: 15, borderRadius: 16, width: '100%', alignItems: 'center' },
  secondaryActionText: { color: '#F8FAFC', fontWeight: '800', fontSize: 14, letterSpacing: 0.8 },
  bottomPowerBtn: { width: BOARD_WIDTH, backgroundColor: '#FBBF24', paddingVertical: 15, borderRadius: 18, alignItems: 'center', marginBottom: 6 },
  bottomPowerBtnOff: { backgroundColor: '#131A2A' },
  bottomPowerText: { color: '#0B0F19', fontWeight: '900', fontSize: 13, letterSpacing: 0.6 },
});
