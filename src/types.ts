export type GameStatus = 'LOBBY' | 'DEPLOYING' | 'PLAYING' | 'FINISHED';

export type FacilityType = 'COMMAND' | 'DESTROYER' | 'SUBMARINE' | 'HELIPAD' | 'RADAR';

export interface FacilityInfo {
  type: FacilityType;
  name: string;
  size: number;
  color: string;
}

export const FACILITY_TEMPLATES: Record<FacilityType, FacilityInfo> = {
  COMMAND: { type: 'COMMAND', name: '防衛總部', size: 4, color: '#f59e0b' }, // 橘色
  DESTROYER: { type: 'DESTROYER', name: '驅逐艦', size: 3, color: '#3b82f6' }, // 藍色
  SUBMARINE: { type: 'SUBMARINE', name: '潛水艇', size: 2, color: '#10b981' }, // 綠色
  HELIPAD: { type: 'HELIPAD', name: '直升機平台', size: 2, color: '#8b5cf6' }, // 紫色
  RADAR: { type: 'RADAR', name: '雷達站', size: 1, color: '#ec4899' }, // 粉色
};

export interface PlacedFacility {
  type: FacilityType;
  coordinates: string[]; // 例如 ['A1', 'A2', 'A3', 'A4']
  hits: string[]; // 被擊中的座標列表，例如 ['A2']
  isDestroyed: boolean;
}

export interface GridCell {
  coordinate: string; // 例如 'A1'
  facilityType: FacilityType | null;
  isHit: boolean; // 是否被轟炸過
}

export interface Player {
  id: string;
  name: string;
  isReady: boolean;
  isEliminated: boolean;
  grid: Record<string, GridCell>; // 自己的海域 (key 為 'A1'~'J10')
  facilities: PlacedFacility[]; // 自己部署的設施
  shotsHistory: Record<string, Record<string, 'HIT' | 'MISS'>>; // 攻擊其他玩家的歷史記錄。外層 key 是被攻擊玩家的 ID，內層 key 是座標 (如 'A1')，值是 'HIT' 或 'MISS'
}

export interface CombatLog {
  id: string;
  timestamp: string;
  message: string;
  type: 'info' | 'attack' | 'elimination' | 'system' | 'victory';
  round?: number | null;
}

export interface Room {
  code: string;
  players: Player[];
  hostId: string;
  status: GameStatus;
  currentTurnIdx: number; // 當前輪到 players 陣列中的第幾個玩家
  roundNumber: number;
  logs: CombatLog[];
  winnerId: string | null;
  maxShotsPerTurn: number; // 每回合可進行的轟炸次數 (一般為 1~2 次)
}
