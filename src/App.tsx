import React, { useState, useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { 
  Shield, 
  Target, 
  Radio, 
  Volume2, 
  VolumeX, 
  User, 
  Users, 
  Crown, 
  Play, 
  RefreshCw, 
  Bomb, 
  CheckCircle,
  HelpCircle,
  LogOut
} from 'lucide-react';
import { Room, FacilityType, FACILITY_TEMPLATES, GridCell } from './types';
import audio from './utils/audio';
import './App.css';

// 建立 Socket.io 連線物件
const socket: Socket = io();

const COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const ROWS = Array.from({ length: 10 }, (_, i) => i + 1);

export default function App() {
  // 玩家連線與大廳狀態
  const [playerName, setPlayerName] = useState<string>(() => {
    return localStorage.getItem('naval_playerName') || '';
  });
  const [roomCodeInput, setRoomCodeInput] = useState<string>('');
  const [room, setRoom] = useState<Room | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [inRoom, setInRoom] = useState<boolean>(false);
  const [mute, setMute] = useState<boolean>(false);

  // 設施佈署狀態
  const [selectedFacilityType, setSelectedFacilityType] = useState<FacilityType | null>(null);
  const [placeDirection, setPlaceDirection] = useState<'H' | 'V'>('H'); // H: 水平, V: 垂直
  const [localPlacedFacilities, setLocalPlacedFacilities] = useState<{ type: FacilityType; coordinates: string[] }[]>([]);
  const [hoveredCoordinate, setHoveredCoordinate] = useState<string | null>(null);

  // 戰鬥狀態
  const [activeRadarTabId, setActiveRadarTabId] = useState<string>(''); // 當前在雷達上看的對手 ID
  const [selectedShots, setSelectedShots] = useState<{ targetId: string; coordinate: string }[]>([]); // 本回合準備轟炸的座標

  // 輔助 Ref
  const logEndRef = useRef<HTMLDivElement>(null);

  // 取得自己 (當前玩家) 在 Room 物件中的實例
  const getSelfPlayer = () => {
    if (!room) return null;
    return room.players.find(p => p.id === socket.id) || null;
  };

  const self = getSelfPlayer();

  // 自動捲動日誌到最底端
  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [room?.logs]);

  // 註冊 Socket 監聽事件
  useEffect(() => {
    socket.on('connect', () => {
      console.log('Socket 已連線:', socket.id);
    });

    socket.on('room-updated', (updatedRoom: Room) => {
      setRoom(updatedRoom);
      setInRoom(true);
      setErrorMsg('');

      // 檢查是否剛切換到戰鬥階段，若是，預設選取第一個合法的對手作為雷達分頁
      const selfPlayer = updatedRoom.players.find(p => p.id === socket.id);
      if (updatedRoom.status === 'PLAYING' || updatedRoom.status === 'FINISHED') {
        const otherAlivePlayers = updatedRoom.players.filter(
          p => p.id !== socket.id && !p.isEliminated
        );
        const otherPlayers = updatedRoom.players.filter(p => p.id !== socket.id);
        
        // 優先選取存活的對手
        if (otherAlivePlayers.length > 0) {
          setActiveRadarTabId(prev => {
            const stillAlive = otherAlivePlayers.find(p => p.id === prev);
            return stillAlive ? prev : otherAlivePlayers[0].id;
          });
        } else if (otherPlayers.length > 0) {
          setActiveRadarTabId(prev => {
            const exists = otherPlayers.find(p => p.id === prev);
            return exists ? prev : otherPlayers[0].id;
          });
        }
      }

      // 如果剛輪到自己，播放警報音效
      if (
        updatedRoom.status === 'PLAYING' &&
        updatedRoom.players[updatedRoom.currentTurnIdx]?.id === socket.id &&
        selfPlayer && !selfPlayer.isEliminated
      ) {
        if (!mute) audio.playWarning();
      }
    });

    socket.on('error-msg', (msg: string) => {
      setErrorMsg(msg);
      if (!mute) audio.playWarning();
      setTimeout(() => {
        setErrorMsg(prev => prev === msg ? '' : prev);
      }, 4000);
    });

    // 接收轟炸後續的爆炸音效控制
    socket.on('fire-results', (results: { isHit: boolean; destroyedFacilityName: string | null }[]) => {
      if (mute) return;
      
      // 依序播放導彈落下的聲效與爆炸聲
      results.forEach((res, index) => {
        setTimeout(() => {
          audio.playLaunch();
          setTimeout(() => {
            if (res.isHit) {
              audio.playExplosion();
            } else {
              audio.playSplash();
            }
          }, 800); // 導彈哨音播 800ms 後爆炸/濺水
        }, index * 1000); // 每一發飛彈間隔 1 秒發射
      });
    });

    socket.on('eliminated-notification', () => {
      if (!mute) audio.playEliminated();
    });

    return () => {
      socket.off('connect');
      socket.off('room-updated');
      socket.off('error-msg');
      socket.off('fire-results');
      socket.off('eliminated-notification');
    };
  }, [mute]);

  // 當房間狀態切換到 FINISHED，且自己是勝利者時，播放勝利音效
  useEffect(() => {
    if (room?.status === 'FINISHED' && room.winnerId === socket.id && !mute) {
      audio.playVictory();
    }
  }, [room?.status, room?.winnerId, mute]);

  // 音效開關切換
  const toggleMute = () => {
    setMute(!mute);
    if (mute) {
      audio.playClick();
    }
  };

  // 儲存玩家名稱
  const handleSavePlayerName = (name: string) => {
    setPlayerName(name);
    localStorage.setItem('naval_playerName', name);
  };

  // 建立房間
  const handleCreateRoom = () => {
    if (!playerName.trim()) {
      setErrorMsg('請輸入您的指揮官代號！');
      return;
    }
    if (!mute) audio.playClick();
    socket.emit('create-room', { playerName });
  };

  // 加入房間
  const handleJoinRoom = () => {
    if (!playerName.trim()) {
      setErrorMsg('請輸入您的指揮官代號！');
      return;
    }
    if (!roomCodeInput.trim()) {
      setErrorMsg('請輸入 5 位房間代碼！');
      return;
    }
    if (!mute) audio.playClick();
    socket.emit('join-room', { roomCode: roomCodeInput, playerName });
  };

  // 準備
  const handleToggleReady = () => {
    if (!mute) audio.playClick();
    socket.emit('toggle-ready', { roomCode: room?.code });
  };

  // 開始遊戲部署
  const handleStartGame = () => {
    if (!mute) audio.playClick();
    socket.emit('start-deployment', { roomCode: room?.code });
  };

  // 退出大廳 / 返回主選單
  const handleLeaveRoom = () => {
    if (!mute) audio.playClick();
    window.location.reload();
  };

  // 重新啟動遊戲 (房主可重設)
  const handleRestartGame = () => {
    if (!mute) audio.playClick();
    setSelectedFacilityType(null);
    setLocalPlacedFacilities([]);
    setSelectedShots([]);
    socket.emit('restart-game', { roomCode: room?.code });
  };

  // 計算特定起點座標、方向、大小的設施所覆蓋的座標列表
  const getCoveredCoordinates = (startCoord: string, direction: 'H' | 'V', size: number): string[] | null => {
    const colStr = startCoord.charAt(0);
    const rowStr = startCoord.substring(1);
    
    const startColIdx = COLS.indexOf(colStr);
    const startRowVal = parseInt(rowStr);

    if (startColIdx === -1 || isNaN(startRowVal)) return null;

    const coords: string[] = [];

    for (let i = 0; i < size; i++) {
      if (direction === 'H') {
        const nextColIdx = startColIdx + i;
        if (nextColIdx >= 10) return null; // 超出右側邊界
        coords.push(`${COLS[nextColIdx]}${startRowVal}`);
      } else {
        const nextRowVal = startRowVal + i;
        if (nextRowVal > 10) return null; // 超出下側邊界
        coords.push(`${colStr}${nextRowVal}`);
      }
    }

    return coords;
  };

  // 檢查是否可放置設施於該區域
  const checkPlacementValidity = (coords: string[], facilityType: FacilityType): boolean => {
    // 檢查是否與已放置的其他本地設施重疊
    const allOccupied = localPlacedFacilities.flatMap(f => f.coordinates);
    const isOverlap = coords.some(c => allOccupied.includes(c));
    if (isOverlap) return false;

    // 檢查該設施類型是否已經放置過了
    const alreadyPlaced = localPlacedFacilities.some(f => f.type === facilityType);
    if (alreadyPlaced) return false;

    return true;
  };

  // 點擊網格放置設施 (本地狀態)
  const handleCellClickDeployment = (coord: string) => {
    if (!selectedFacilityType) return;
    
    const info = FACILITY_TEMPLATES[selectedFacilityType];
    const coords = getCoveredCoordinates(coord, placeDirection, info.size);

    if (!coords || !checkPlacementValidity(coords, selectedFacilityType)) {
      if (!mute) audio.playWarning();
      return;
    }

    // 成功放置
    if (!mute) audio.playPlace();
    setLocalPlacedFacilities([
      ...localPlacedFacilities,
      { type: selectedFacilityType, coordinates: coords }
    ]);
    setSelectedFacilityType(null); // 放完後取消選取
  };

  // 清除所有佈署
  const handleResetDeployment = () => {
    if (!mute) audio.playClick();
    setLocalPlacedFacilities([]);
    setSelectedFacilityType(null);
  };

  // 提交佈署
  const handleSubmitDeployment = () => {
    if (localPlacedFacilities.length !== 5) {
      setErrorMsg('請擺放所有 5 個軍事設施後才能提交！');
      return;
    }
    if (!mute) audio.playClick();
    socket.emit('submit-layout', {
      roomCode: room?.code,
      facilities: localPlacedFacilities
    });
  };

  // 在戰術雷達上「選擇/鎖定」或「取消鎖定」攻擊座標
  const handleRadarCellClick = (targetId: string, coordinate: string) => {
    if (!room || room.status !== 'PLAYING') return;
    
    const turnPlayer = room.players[room.currentTurnIdx];
    if (turnPlayer?.id !== socket.id) return; // 非當前回合
    if (self?.isEliminated) return;

    // 找到被轟炸玩家
    const targetPlayer = room.players.find(p => p.id === targetId);
    if (!targetPlayer || targetPlayer.isEliminated) return;

    // 檢查是否該座標已被炸過 (從已同步的 grid 來判斷)
    if (targetPlayer.grid[coordinate]?.isHit) {
      if (!mute) audio.playWarning();
      return;
    }

    // 檢查是否已經被選取
    const existingIndex = selectedShots.findIndex(
      s => s.targetId === targetId && s.coordinate === coordinate
    );

    if (existingIndex !== -1) {
      // 取消選取
      if (!mute) audio.playClick();
      setSelectedShots(selectedShots.filter((_, idx) => idx !== existingIndex));
    } else {
      // 檢查是否超過本回合最大轟炸次數
      if (selectedShots.length >= room.maxShotsPerTurn) {
        // 如果已經滿了，把最舊的那個移除，換成新的，或者給予警告
        if (room.maxShotsPerTurn === 1) {
          setSelectedShots([{ targetId, coordinate }]);
          if (!mute) audio.playClick();
        } else {
          // maxShotsPerTurn 是 2
          setSelectedShots([selectedShots[1], { targetId, coordinate }]);
          if (!mute) audio.playClick();
        }
      } else {
        // 直接新增
        if (!mute) audio.playClick();
        setSelectedShots([...selectedShots, { targetId, coordinate }]);
      }
    }
  };

  // 發射導彈 (送出轟炸)
  const handleFireShots = () => {
    if (selectedShots.length === 0) return;
    
    // 發送給伺服器
    socket.emit('fire-shots', {
      roomCode: room?.code,
      shots: selectedShots
    });

    // 清空本地選取
    setSelectedShots([]);
  };

  // 計算某個 coordinate 在部署 hover 時是否合法
  const getHoverClass = (coord: string): string => {
    if (!selectedFacilityType || !hoveredCoordinate) return '';
    
    const info = FACILITY_TEMPLATES[selectedFacilityType];
    const coords = getCoveredCoordinates(hoveredCoordinate, placeDirection, info.size);
    if (!coords) return '';

    const isInside = coords.includes(coord);
    if (!isInside) return '';

    const isValid = checkPlacementValidity(coords, selectedFacilityType);
    return isValid ? 'placement-valid' : 'placement-invalid';
  };

  // 取得某格子在本地佈署狀態下的設施類型 (用於前端渲染佈署畫面)
  const getLocalFacilityTypeAt = (coord: string): FacilityType | null => {
    const found = localPlacedFacilities.find(f => f.coordinates.includes(coord));
    return found ? found.type : null;
  };

  // 主渲染邏輯
  return (
    <div style={{ maxWidth: '1280px', margin: '0 auto', padding: '20px 15px' }}>
      
      {/* 頂部導航 / 控制區 */}
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Radio className="text-cyan" style={{ color: 'var(--cyan-glow)', animation: 'pulse 1.5s infinite' }} />
          <h1 className="cyber-title" style={{ margin: 0, fontSize: '1.6rem' }}>多人海戰防衛戰</h1>
          <span style={{ fontSize: '11px', background: 'rgba(0, 242, 254, 0.1)', padding: '2px 8px', borderRadius: '10px', color: 'var(--cyan-glow)', fontFamily: 'Orbitron' }}>
            v1.0.0 BATTLE ROYALE
          </span>
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button className="cyber-btn" onClick={toggleMute} style={{ padding: '6px 12px' }} title={mute ? "打開聲音" : "靜音"}>
            {mute ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          
          {inRoom && room && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span className="lobby-code-badge">{room.code}</span>
              <button className="cyber-btn btn-red" onClick={handleLeaveRoom} style={{ padding: '6px 12px' }}>
                <LogOut size={16} style={{ marginRight: '4px' }} /> 退出房間
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 錯誤警告區 */}
      {errorMsg && (
        <div className="alert-banner error" style={{ marginBottom: '20px' }}>
          <span>⚠️ 錯誤回報：{errorMsg}</span>
        </div>
      )}

      {/* 1. 主登入 / 建立 / 加入房間畫面 */}
      {!inRoom && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
          <div className="cyber-panel" style={{ width: '100%', maxWidth: '480px', padding: '30px' }}>
            <div style={{ textAlign: 'center', marginBottom: '24px' }}>
              <Shield size={48} style={{ color: 'var(--cyan-glow)', marginBottom: '10px' }} />
              <h2 style={{ fontFamily: 'Orbitron', fontWeight: 900, color: '#fff', margin: '5px 0' }}>BATTLE STATION</h2>
              <p style={{ color: '#94a3b8', fontSize: '14px', margin: 0 }}>請輸入指揮官代號以啟動量子戰術海圖</p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              <div>
                <label style={{ display: 'block', marginBottom: '8px', fontSize: '14px', color: 'rgba(255,255,255,0.7)', fontWeight: 'bold' }}>
                  指揮官代號 (姓名)：
                </label>
                <div style={{ position: 'relative' }}>
                  <User size={18} style={{ position: 'absolute', left: '12px', top: '12px', color: '#64748b' }} />
                  <input
                    type="text"
                    className="cyber-input"
                    placeholder="例如：Admiral Nimitz"
                    value={playerName}
                    onChange={(e) => handleSavePlayerName(e.target.value)}
                    style={{ paddingLeft: '38px' }}
                  />
                </div>
              </div>

              <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <button className="cyber-btn btn-green" onClick={handleCreateRoom} style={{ width: '100%', padding: '12px' }}>
                  <Crown size={18} style={{ marginRight: '6px' }} /> 建立新海防房間
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '8px 0' }}>
                  <div style={{ flex: 1, height: '1px', background: 'rgba(255,255,255,0.1)' }}></div>
                  <span style={{ fontSize: '12px', color: '#64748b', textTransform: 'uppercase', letterSpacing: '1px' }}>或加入既有</span>
                  <div style={{ flex: 1, height: '1px', background: 'rgba(255,255,255,0.1)' }}></div>
                </div>

                <div style={{ display: 'flex', gap: '10px' }}>
                  <input
                    type="text"
                    className="cyber-input"
                    placeholder="請輸入 5 位代碼"
                    maxLength={5}
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                    style={{ flex: 1, fontFamily: 'Orbitron', letterSpacing: '2px', textAlign: 'center', fontSize: '1.1rem' }}
                  />
                  <button className="cyber-btn" onClick={handleJoinRoom} style={{ flex: 1 }}>
                    <Users size={16} style={{ marginRight: '6px' }} /> 加入房間
                  </button>
                </div>
              </div>
            </div>
            
            <div style={{ marginTop: '24px', background: 'rgba(255,255,255,0.02)', padding: '12px', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.04)', fontSize: '12px', color: '#64748b' }}>
              <div style={{ fontWeight: 'bold', color: '#94a3b8', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <HelpCircle size={14} /> 戰略指引：
              </div>
              本遊戲支援 2 至 8 人同時對戰。玩家各自佈署 5 艘海戰設施。遊戲採回合制，每回合可針對 1 或 2 名玩家猜測座標實施轟炸。摧毀對方全部設施即可將其淘汰，堅持到最後的指揮官獲勝！
            </div>
          </div>
        </div>
      )}

      {/* 2. 房間大廳階段 (Lobby) */}
      {inRoom && room && room.status === 'LOBBY' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', minHeight: '60vh' }}>
          
          {/* 左側：玩家清單與準備 */}
          <div className="cyber-panel">
            <h3 style={{ marginTop: 0, borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Users size={20} style={{ color: 'var(--cyan-glow)' }} />
              大廳玩家列表 ({room.players.length} / 8)
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '24px' }}>
              {room.players.map(p => {
                const isHost = p.id === room.hostId;
                const isSelf = p.id === socket.id;
                let cardClass = 'lobby-player-card';
                if (p.isReady) cardClass += ' ready';
                if (isHost) cardClass += ' host';

                return (
                  <div key={p.id} className={cardClass}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      {isHost ? <Crown size={16} style={{ color: 'var(--amber-glow)' }} /> : <User size={16} style={{ color: '#94a3b8' }} />}
                      <span style={{ fontWeight: isSelf ? 'bold' : 'normal', color: isSelf ? 'var(--cyan-glow)' : '#fff' }}>
                        {p.name} {isSelf && ' (您)'}
                      </span>
                    </div>

                    <div>
                      {isHost ? (
                        <span style={{ fontSize: '12px', background: 'rgba(245, 158, 11, 0.15)', color: 'var(--amber-glow)', padding: '2px 8px', borderRadius: '4px' }}>房主</span>
                      ) : p.isReady ? (
                        <span style={{ fontSize: '12px', background: 'rgba(0, 245, 212, 0.15)', color: 'var(--green-glow)', padding: '2px 8px', borderRadius: '4px' }}>已準備</span>
                      ) : (
                        <span style={{ fontSize: '12px', background: 'rgba(255, 255, 255, 0.05)', color: '#64748b', padding: '2px 8px', borderRadius: '4px' }}>未準備</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button 
                className={`cyber-btn ${self?.isReady ? 'btn-red' : 'btn-green'}`} 
                onClick={handleToggleReady}
                style={{ flex: 1 }}
              >
                {self?.isReady ? '取消準備' : '準備就緒'}
              </button>

              {self?.id === room.hostId && (
                <button 
                  className="cyber-btn btn-amber" 
                  onClick={handleStartGame} 
                  disabled={room.players.length < 2 || room.players.filter(p => p.id !== room.hostId && !p.isReady).length > 0}
                  style={{ flex: 1 }}
                >
                  <Play size={16} style={{ marginRight: '6px' }} /> 啟動海戰
                </button>
              )}
            </div>

            {self?.id === room.hostId && room.players.length < 2 && (
              <p style={{ color: 'var(--amber-glow)', fontSize: '12px', marginTop: '12px', textAlign: 'center' }}>
                ⚠️ 至少需要 2 名玩家才能開始遊戲。
              </p>
            )}
            
            {self?.id === room.hostId && room.players.length >= 2 && room.players.some(p => p.id !== room.hostId && !p.isReady) && (
              <p style={{ color: 'var(--amber-glow)', fontSize: '12px', marginTop: '12px', textAlign: 'center' }}>
                ⚠️ 必須等待所有其他玩家都標記「已準備」後，您才能啟動遊戲。
              </p>
            )}
          </div>

          {/* 右側：戰略通訊日誌 (大廳) */}
          <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column' }}>
            <h3 style={{ marginTop: 0, borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Radio size={20} style={{ color: 'var(--cyan-glow)' }} />
              戰略通訊日誌
            </h3>

            <div className="combat-logs-container" style={{ flex: 1 }}>
              {room.logs.map(log => (
                <div key={log.id} className={`combat-log-item log-${log.type}`}>
                  <span className="time">[{log.timestamp}]</span>
                  <span>{log.message}</span>
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      )}

      {/* 3. 秘密佈署階段 (DEPLOYING) */}
      {inRoom && room && room.status === 'DEPLOYING' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '24px' }}>
          
          {/* 左側：10x10 海域地圖與放置控制 */}
          <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Shield size={20} style={{ color: 'var(--green-glow)' }} />
                防衛海域地圖佈置 (GRID DEPLOYMENT)
              </h3>
              
              <div style={{ display: 'flex', gap: '10px' }}>
                <button 
                  className="cyber-btn" 
                  onClick={() => setPlaceDirection(placeDirection === 'H' ? 'V' : 'H')}
                  style={{ padding: '6px 12px', fontSize: '13px' }}
                >
                  旋轉方向: <span className="direction-indicator">{placeDirection === 'H' ? '水平' : '垂直'}</span> (可按R鍵)
                </button>
                
                <button 
                  className="cyber-btn btn-red" 
                  onClick={handleResetDeployment}
                  style={{ padding: '6px 12px', fontSize: '13px' }}
                >
                  重置擺放
                </button>
              </div>
            </div>

            {/* 鍵盤監聽 R 鍵旋轉 */}
            <div 
              tabIndex={0} 
              onKeyDown={(e) => {
                if (e.key === 'r' || e.key === 'R') {
                  setPlaceDirection(prev => prev === 'H' ? 'V' : 'H');
                }
              }}
              style={{ outline: 'none', display: 'flex', justifyContent: 'center', width: '100%', padding: '10px' }}
            >
              <div className="naval-grid">
                {/* 第一列空白 corner */}
                <div className="grid-header"></div>
                {/* A-J */}
                {COLS.map(c => (
                  <div key={c} className="grid-header">{c}</div>
                ))}

                {/* 1-10 列 */}
                {ROWS.map(r => (
                  <React.Fragment key={r}>
                    {/* 列號 */}
                    <div className="grid-header">{r}</div>
                    
                    {/* A-J 格子 */}
                    {COLS.map(c => {
                      const coord = `${c}${r}`;
                      const localFacType = getLocalFacilityTypeAt(coord);
                      const isOccupied = localFacType !== null;
                      const hoverClass = getHoverClass(coord);

                      let cellClass = 'grid-cell';
                      if (isOccupied) cellClass += ` cell-occupied facility-${localFacType}`;
                      if (hoverClass) cellClass += ` ${hoverClass}`;

                      return (
                        <div
                          key={coord}
                          className={cellClass}
                          onMouseEnter={() => setHoveredCoordinate(coord)}
                          onMouseLeave={() => setHoveredCoordinate(null)}
                          onClick={() => handleCellClickDeployment(coord)}
                          title={coord}
                        >
                          {/* 如果有擺放，顯示其代號首字 */}
                          {isOccupied && FACILITY_TEMPLATES[localFacType].name.charAt(0)}
                        </div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>

            <p style={{ color: '#64748b', fontSize: '12px', marginTop: '14px', margin: 0, textAlign: 'center' }}>
              💡 提示：點擊右側列表選擇設施，在上方海域中點擊某格子即可放下。放置前可點擊旋轉按鈕或在畫面上按下 <b>[ R ]</b> 鍵切換「水平/垂直」。
            </p>
          </div>

          {/* 右側：設施清單與提交 */}
          <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <h3 style={{ marginTop: 0, borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '10px' }}>
                設施調配清單
              </h3>

              <div className="deployment-panel" style={{ marginBottom: '24px' }}>
                {(Object.keys(FACILITY_TEMPLATES) as FacilityType[]).map(type => {
                  const info = FACILITY_TEMPLATES[type];
                  const placedCount = localPlacedFacilities.filter(f => f.type === type).length;
                  const maxCount = 1; // 本遊戲設定每種設施各 1 個
                  const isPlaced = placedCount >= maxCount;
                  const isSelected = selectedFacilityType === type;

                  let itemClass = 'facility-to-place';
                  if (isPlaced) itemClass += ' placed';
                  else if (isSelected) itemClass += ' selected';

                  return (
                    <div 
                      key={type} 
                      className={itemClass}
                      onClick={() => {
                        if (!isPlaced) {
                          if (!mute) audio.playClick();
                          setSelectedFacilityType(type);
                        }
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ 
                          width: '12px', 
                          height: '12px', 
                          borderRadius: '2px', 
                          background: info.color,
                          boxShadow: `0 0 8px ${info.color}` 
                        }}></div>
                        <div>
                          <div style={{ fontWeight: 'bold', fontSize: '14px' }}>{info.name}</div>
                          <div style={{ fontSize: '11px', color: '#64748b' }}>佔用 {info.size} 格</div>
                        </div>
                      </div>

                      <div style={{ fontSize: '12px', fontWeight: 'bold' }}>
                        {isPlaced ? (
                          <span style={{ color: 'var(--green-glow)', display: 'flex', alignItems: 'center', gap: '2px' }}>
                            <CheckCircle size={14} /> 已擺放
                          </span>
                        ) : (
                          <span style={{ color: 'var(--cyan-glow)' }}>未擺放</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              {self?.isReady ? (
                <div style={{ textAlign: 'center', padding: '16px', background: 'rgba(0, 245, 212, 0.06)', border: '1px dashed var(--green-glow)', borderRadius: '4px', color: 'var(--green-glow)', fontWeight: 'bold', fontSize: '14px' }}>
                  ⏳ 已提交防守配置，等待其他指揮官中...
                </div>
              ) : (
                <button 
                  className="cyber-btn btn-green" 
                  onClick={handleSubmitDeployment}
                  disabled={localPlacedFacilities.length !== 5}
                  style={{ width: '100%', padding: '12px', fontSize: '15px' }}
                >
                  確認佈署並送出鎖定 (SUBMIT LAYOUT)
                </button>
              )}

              <div style={{ marginTop: '16px', fontSize: '12px', color: '#64748b', textAlign: 'center' }}>
                目前進度: {localPlacedFacilities.length} / 5 個設施已擺放
              </div>
            </div>

          </div>

        </div>
      )}

      {/* 4. 戰鬥與旁觀階段 (PLAYING / FINISHED) */}
      {inRoom && room && (room.status === 'PLAYING' || room.status === 'FINISHED') && (
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '24px' }}>
          
          {/* 左側：核心戰場面板 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            
            {/* 回合提示條 */}
            {room.status === 'PLAYING' ? (
              room.players[room.currentTurnIdx]?.id === socket.id ? (
                <div className="turn-banner my-turn">
                  🔴 指揮中心警報：現在輪到您的攻擊回合！您可選擇 1~2 名對手並鎖定座標轟炸 (剩餘 {room.maxShotsPerTurn - selectedShots.length} 發)
                </div>
              ) : (
                <div className="turn-banner">
                  ⚡ 戰術分析中... 目前是 [ {room.players[room.currentTurnIdx]?.name} ] 的攻擊回合。請維持警戒狀態！
                </div>
              )
            ) : (
              <div className="turn-banner" style={{ background: 'rgba(52, 211, 153, 0.1)', borderColor: 'var(--green-glow)', color: 'var(--green-glow)', textShadow: '0 0 10px var(--green-glow)' }}>
                🏆 戰鬥已分出勝負！最終獲勝指揮官：{room.players.find(p => p.id === room.winnerId)?.name || '無人'}
              </div>
            )}

            {/* 雙地圖切換 (己方防衛 VS 敵軍雷達) */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '20px' }}>
              
              {/* 敵軍戰術雷達 (用於攻擊) */}
              <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
                  <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Target size={20} style={{ color: 'var(--cyan-glow)' }} />
                    敵軍戰術雷達 (TACTICAL RADAR TARGETING)
                  </h3>
                  
                  {/* 回合送出按鈕 */}
                  {room.status === 'PLAYING' && room.players[room.currentTurnIdx]?.id === socket.id && !self?.isEliminated && (
                    <button 
                      className="cyber-btn btn-red"
                      onClick={handleFireShots}
                      disabled={selectedShots.length === 0}
                      style={{ padding: '8px 16px', fontSize: '13px' }}
                    >
                      <Bomb size={16} style={{ marginRight: '6px' }} />
                      發射導彈轟炸 ({selectedShots.length} / {room.maxShotsPerTurn} 發)
                    </button>
                  )}
                </div>

                {/* 對手切換分頁 */}
                <div className="target-tabs" style={{ width: '100%' }}>
                  {room.players
                    .filter(p => p.id !== socket.id)
                    .map(p => {
                      const isActive = activeRadarTabId === p.id;
                      const isEliminated = p.isEliminated;
                      const lockedShotsForThisTarget = selectedShots.filter(s => s.targetId === p.id);

                      let tabClass = 'target-tab';
                      if (isActive) tabClass += ' active';
                      if (isEliminated) tabClass += ' eliminated';

                      return (
                        <div 
                          key={p.id} 
                          className={tabClass}
                          onClick={() => {
                            if (!isEliminated) {
                              if (!mute) audio.playClick();
                              setActiveRadarTabId(p.id);
                            }
                          }}
                        >
                          <User size={14} />
                          <span>{p.name}</span>
                          {isEliminated ? (
                            <span style={{ fontSize: '10px', background: 'rgba(244, 63, 94, 0.2)', padding: '1px 4px', borderRadius: '3px', color: 'var(--red-glow)' }}>已淘汰</span>
                          ) : (
                            lockedShotsForThisTarget.length > 0 && (
                              <span style={{ fontSize: '10px', background: 'red', color: 'white', padding: '1px 5px', borderRadius: '50%', fontWeight: 'bold' }}>
                                {lockedShotsForThisTarget.length}
                              </span>
                            )
                          )}
                        </div>
                      );
                    })}
                </div>

                {/* 敵方地圖顯示 */}
                {(() => {
                  const targetPlayer = room.players.find(p => p.id === activeRadarTabId);
                  
                  if (!targetPlayer) {
                    return <div style={{ height: '300px', display: 'flex', alignItems: 'center', color: '#64748b' }}>找不到其他玩家。</div>;
                  }

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
                      <div style={{ marginBottom: '10px', fontSize: '13px', color: '#94a3b8', display: 'flex', justifyContent: 'space-between', width: '100%', maxWidth: '420px' }}>
                        <span>
                          目標：<b>{targetPlayer.name}</b> 的海防網格
                        </span>
                        <span style={{ color: 'var(--red-glow)' }}>
                          已擊沉設施: {targetPlayer.facilities.filter(f => f.isDestroyed).length} / 5
                        </span>
                      </div>

                      <div className="naval-grid">
                        <div className="grid-header"></div>
                        {COLS.map(c => (
                          <div key={c} className="grid-header">{c}</div>
                        ))}

                        {ROWS.map(r => (
                          <React.Fragment key={r}>
                            <div className="grid-header">{r}</div>
                            {COLS.map(c => {
                              const coord = `${c}${r}`;
                              const cell: GridCell = targetPlayer.grid[coord] || { coordinate: coord, facilityType: null, isHit: false };
                              
                              // 檢查本地是否已經鎖定這個格子準備要炸
                              const isLocallyLocked = selectedShots.some(
                                s => s.targetId === targetPlayer.id && s.coordinate === coord
                              );

                              let cellClass = 'grid-cell';
                              if (cell.isHit) {
                                cellClass += ' cell-hit';
                                if (cell.facilityType) cellClass += ' has-facility';
                                else cellClass += ' no-facility';
                              }
                              if (isLocallyLocked) cellClass += ' target-locked';

                              return (
                                <div
                                  key={coord}
                                  className={cellClass}
                                  onClick={() => handleRadarCellClick(targetPlayer.id, coord)}
                                  title={coord}
                                >
                                  {/* 戰爭迷霧：不顯示任何設施名稱，只在被炸過且擊中時顯示 💥 在 CSS 中處理 */}
                                </div>
                              );
                            })}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  );
                })()}

              </div>

              {/* 己方防衛海域地圖 (顯示自己被打的狀態) */}
              <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <h3 style={{ margin: '0 0 14px 0', alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Shield size={20} style={{ color: 'var(--green-glow)' }} />
                  己方防衛海域 (MY DEFENSE MAP) 
                  {self?.isEliminated && <span style={{ color: 'var(--red-glow)', fontSize: '12px' }}>(已淘汰，觀戰中)</span>}
                </h3>

                <div className="naval-grid">
                  <div className="grid-header"></div>
                  {COLS.map(c => (
                    <div key={c} className="grid-header">{c}</div>
                  ))}

                  {ROWS.map(r => (
                    <React.Fragment key={r}>
                      <div className="grid-header">{r}</div>
                      {COLS.map(c => {
                        const coord = `${c}${r}`;
                        const cell = self?.grid[coord];
                        const isHit = cell?.isHit || false;
                        const facType = cell?.facilityType || null;

                        let cellClass = 'grid-cell';
                        if (facType) cellClass += ` facility-${facType}`;
                        if (isHit) {
                          cellClass += ' cell-hit';
                          if (facType) cellClass += ' has-facility';
                          else cellClass += ' no-facility';
                        }

                        return (
                          <div key={coord} className={cellClass} title={coord}>
                            {facType && FACILITY_TEMPLATES[facType].name.charAt(0)}
                          </div>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </div>

                {/* 顯示自己設施的受損進度 */}
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center', width: '100%', marginTop: '16px' }}>
                  {self?.facilities.map((f, i) => {
                    const info = FACILITY_TEMPLATES[f.type];
                    return (
                      <div key={i} style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '6px', 
                        fontSize: '11px',
                        background: 'rgba(255,255,255,0.03)',
                        padding: '4px 8px',
                        borderRadius: '3px',
                        border: '1px solid rgba(255,255,255,0.05)',
                        opacity: f.isDestroyed ? 0.4 : 1
                      }}>
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: info.color }}></div>
                        <span style={{ textDecoration: f.isDestroyed ? 'line-through' : 'none' }}>{info.name}</span>
                        <span>({f.hits.length}/{info.size})</span>
                        {f.isDestroyed && <span style={{ color: 'var(--red-glow)', fontWeight: 'bold' }}>擊毀</span>}
                      </div>
                    );
                  })}
                </div>
              </div>

            </div>

          </div>

          {/* 右側：戰略控制、玩家生存清單與戰報日誌 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            
            {/* 玩家生存狀況面板 */}
            <div className="cyber-panel">
              <h3 style={{ marginTop: 0, borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '8px', fontSize: '15px' }}>
                戰場存活名冊
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {room.players.map(p => {
                  const isSelf = p.id === socket.id;
                  const isTurn = room.players[room.currentTurnIdx]?.id === p.id && room.status === 'PLAYING';
                  const isEliminated = p.isEliminated;

                  return (
                    <div 
                      key={p.id} 
                      style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'space-between', 
                        padding: '8px 12px', 
                        background: isTurn ? 'rgba(0, 242, 254, 0.08)' : 'rgba(255,255,255,0.02)',
                        borderLeft: `4px solid ${isEliminated ? '#ef4444' : isTurn ? '#00f2fe' : '#475569'}`,
                        borderRadius: '0 4px 4px 0',
                        opacity: isEliminated ? 0.5 : 1
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: isSelf ? 'bold' : 'normal', color: isSelf ? 'var(--cyan-glow)' : '#fff', fontSize: '13px' }}>
                          {p.name} {isSelf && ' (您)'}
                        </span>
                        {isTurn && <span style={{ fontSize: '10px', background: 'var(--cyan-glow)', color: '#060a13', padding: '1px 4px', borderRadius: '3px', fontWeight: 'bold' }}>當前回合</span>}
                      </div>

                      <div style={{ fontSize: '12px' }}>
                        {isEliminated ? (
                          <span style={{ color: 'var(--red-glow)', fontWeight: 'bold' }}>💀 已淘汰</span>
                        ) : (
                          <span style={{ color: 'var(--green-glow)' }}>🟢 戰鬥中</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 戰報通訊日誌 */}
            <div className="cyber-panel" style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <h3 style={{ marginTop: 0, borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '8px', fontSize: '15px' }}>
                即時戰報系統
              </h3>

              <div className="combat-logs-container" style={{ flex: 1, height: '300px' }}>
                {room.logs.map(log => (
                  <div key={log.id} className={`combat-log-item log-${log.type}`}>
                    <span className="time">[{log.timestamp}]</span>
                    <span>{log.message}</span>
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>

              {/* 房主在結束後可點擊重啟 */}
              {room.status === 'FINISHED' && self?.id === room.hostId && (
                <button 
                  className="cyber-btn btn-amber" 
                  onClick={handleRestartGame}
                  style={{ width: '100%', marginTop: '12px', padding: '10px' }}
                >
                  <RefreshCw size={14} style={{ marginRight: '6px' }} /> 重新開始一局
                </button>
              )}
            </div>

          </div>

        </div>
      )}

      {/* 底部頁尾 */}
      <footer style={{ marginTop: '40px', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '16px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
        多人海戰防衛戰 (Multiplayer Naval Strike) • 深海雷達戰略模擬終端 • 2026
      </footer>

    </div>
  );
}
