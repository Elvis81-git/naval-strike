import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const PORT = process.env.PORT || 3000;

// 託管前端 Vite 打包後的靜態資源
app.use(express.static(path.join(__dirname, 'dist')));

// 記憶體中儲存所有房間資料
// key: roomCode, value: Room
const rooms = {};

// 生成隨機 5 位大寫英文房間代碼
function generateRoomCode() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// 取得房間中下一個合法的玩家 index (過濾掉已淘汰的玩家)
function getNextTurnIdx(room, currentIdx) {
  const total = room.players.length;
  let nextIdx = (currentIdx + 1) % total;
  for (let i = 0; i < total; i++) {
    if (!room.players[nextIdx].isEliminated) {
      return nextIdx;
    }
    nextIdx = (nextIdx + 1) % total;
  }
  return currentIdx;
}

// 取得當前存活的玩家數量
function getAlivePlayersCount(room) {
  return room.players.filter(p => !p.isEliminated).length;
}

// 取得最後一位存活的玩家
function getLastAlivePlayer(room) {
  return room.players.find(p => !p.isEliminated) || null;
}

// 過濾房間敏感資訊（隱藏其他玩家的設施佈署與無關的防衛網格內容，維護戰爭迷霧）
// 每個 socket 在接收房間資訊時，應該只看得到自己完全的 layout。對別人的 layout 只能看到 shotsHistory
function sanitizeRoomForPlayer(room, playerId) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    currentTurnIdx: room.currentTurnIdx,
    roundNumber: room.roundNumber,
    logs: room.logs,
    winnerId: room.winnerId,
    maxShotsPerTurn: room.maxShotsPerTurn,
    players: room.players.map(p => {
      const isSelf = p.id === playerId;
      // 自己的話：完整保留所有資訊
      if (isSelf) {
        return p;
      }
      // 其他人的話：隱藏其 grid 上的設施配置 (只保留被擊中的標記) 以及其 facilities 的具體座標
      const hiddenGrid = {};
      Object.keys(p.grid).forEach(coord => {
        const cell = p.grid[coord];
        hiddenGrid[coord] = {
          coordinate: cell.coordinate,
          isHit: cell.isHit,
          // 只有當被擊中且該位置確實有設施時，才顯示設施類型，否則一律隱藏 (null)
          facilityType: cell.isHit && cell.facilityType ? cell.facilityType : null,
        };
      });

      return {
        id: p.id,
        name: p.name,
        isReady: p.isReady,
        isEliminated: p.isEliminated,
        grid: hiddenGrid,
        facilities: p.facilities.map(f => ({
          type: f.type,
          isDestroyed: f.isDestroyed,
          // 隱藏具體座標，只傳遞是否被擊毀與擊中次數
          coordinates: [], 
          hits: f.hits,
        })),
        shotsHistory: p.shotsHistory,
      };
    }),
  };
}

// 廣播房間狀態給所有人，但每個玩家接收到的都是過濾後的客製化資料
function broadcastRoomUpdate(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;

  room.players.forEach(player => {
    io.to(player.id).emit('room-updated', sanitizeRoomForPlayer(room, player.id));
  });
}

// 新增一筆戰報日誌
function addLog(room, message, type = 'info') {
  const timestamp = new Date().toLocaleTimeString('zh-TW', { hour12: false });
  const currentRound = (room.status === 'PLAYING' || room.status === 'FINISHED') ? room.roundNumber : null;
  const logEntry = {
    id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    timestamp,
    message,
    type,
    round: currentRound,
  };
  room.logs.push(logEntry);
  
  if (room.status === 'PLAYING' || room.status === 'FINISHED') {
    // 進入戰鬥/結束後，只保留當前及上一回合的日誌，其餘（包含大廳/部署期）的日誌均可清除
    room.logs = room.logs.filter(log => log.round !== null && log.round >= room.roundNumber - 1);
  } else {
    // 大廳/部署階段，最多保留 150 筆紀錄
    if (room.logs.length > 150) {
      room.logs.shift();
    }
  }
}

// 初始化 10x10 空海域網格
function createEmptyGrid() {
  const grid = {};
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  for (let r = 1; r <= 10; r++) {
    cols.forEach(col => {
      const coord = `${col}${r}`;
      grid[coord] = {
        coordinate: coord,
        facilityType: null,
        isHit: false,
      };
    });
  }
  return grid;
}

io.on('connection', (socket) => {
  console.log(`用戶連線: ${socket.id}`);

  // 1. 建立房間
  socket.on('create-room', ({ playerName }) => {
    let roomCode = generateRoomCode();
    // 確保房間代碼不重複
    while (rooms[roomCode]) {
      roomCode = generateRoomCode();
    }

    const hostPlayer = {
      id: socket.id,
      name: playerName || '房主',
      isReady: false,
      isEliminated: false,
      grid: createEmptyGrid(),
      facilities: [],
      shotsHistory: {},
    };

    const newRoom = {
      code: roomCode,
      players: [hostPlayer],
      hostId: socket.id,
      status: 'LOBBY',
      currentTurnIdx: 0,
      roundNumber: 1,
      logs: [],
      winnerId: null,
      maxShotsPerTurn: 2, // 預設每人每回合可攻擊 2 次
    };

    rooms[roomCode] = newRoom;
    socket.join(roomCode);
    
    addLog(newRoom, `玩家 [${hostPlayer.name}] 建立了房間，房代碼：${roomCode}`, 'system');
    
    // 直接更新
    broadcastRoomUpdate(roomCode);
  });

  // 2. 加入房間
  socket.on('join-room', ({ roomCode, playerName }) => {
    const code = roomCode?.toUpperCase();
    const room = rooms[code];

    if (!room) {
      socket.emit('error-msg', '找不到該房間，請確認房間代碼是否正確。');
      return;
    }

    if (room.status !== 'LOBBY') {
      socket.emit('error-msg', '該房間遊戲已經開始，無法加入。');
      return;
    }

    if (room.players.length >= 8) {
      socket.emit('error-msg', '房間已滿 (上限 8 人)。');
      return;
    }

    const newPlayer = {
      id: socket.id,
      name: playerName || `玩家 ${room.players.length + 1}`,
      isReady: false,
      isEliminated: false,
      grid: createEmptyGrid(),
      facilities: [],
      shotsHistory: {},
    };

    room.players.push(newPlayer);
    socket.join(code);

    addLog(room, `玩家 [${newPlayer.name}] 加入了房間`, 'info');
    broadcastRoomUpdate(code);
  });

  // 3. 玩家切換準備狀態 (僅適用於 LOBBY 階段)
  socket.on('toggle-ready', ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    player.isReady = !player.isReady;
    addLog(room, `玩家 [${player.name}] 狀態改為 [${player.isReady ? '已準備' : '未準備'}]`, 'info');
    broadcastRoomUpdate(roomCode);
  });

  // 4. 開始部署階段 (房主發起)
  socket.on('start-deployment', ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room) return;

    if (room.hostId !== socket.id) {
      socket.emit('error-msg', '只有房主可以開始遊戲。');
      return;
    }

    if (room.players.length < 2) {
      socket.emit('error-msg', '遊戲至少需要 2 名玩家才能開始！');
      return;
    }

    // 檢查是否所有非房主玩家都準備了
    const unreadyPlayers = room.players.filter(p => p.id !== room.hostId && !p.isReady);
    if (unreadyPlayers.length > 0) {
      socket.emit('error-msg', `還有玩家尚未準備就緒：${unreadyPlayers.map(p => p.name).join(', ')}`);
      return;
    }

    room.status = 'DEPLOYING';
    // 重設所有玩家準備狀態為 false，用於追蹤是否完成設施擺放
    room.players.forEach(p => {
      p.isReady = false;
    });

    addLog(room, '遊戲開始！請各位指揮官秘密佈署您的軍事設施。', 'system');
    broadcastRoomUpdate(roomCode);
  });

  // 5. 提交設施佈署
  socket.on('submit-layout', ({ roomCode, facilities }) => {
    const room = rooms[roomCode];
    if (!room) return;

    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    if (room.status !== 'DEPLOYING') {
      socket.emit('error-msg', '目前非佈署階段。');
      return;
    }

    // 驗證提交的設施數量是否為 5
    if (!facilities || facilities.length !== 5) {
      socket.emit('error-msg', '請擺放所有 5 個設施後再提交！');
      return;
    }

    // 驗證佈署座標重疊與範圍
    const occupiedCoords = new Set();
    let hasOverlap = false;

    // 將設施覆蓋到玩家 grid
    const freshGrid = createEmptyGrid();
    const placedFacilities = [];

    for (const f of facilities) {
      if (!f.type || !f.coordinates || f.coordinates.length === 0) {
        socket.emit('error-msg', '設施佈署格式錯誤。');
        return;
      }
      
      f.coordinates.forEach(coord => {
        if (occupiedCoords.has(coord)) {
          hasOverlap = true;
        }
        occupiedCoords.add(coord);
        
        if (freshGrid[coord]) {
          freshGrid[coord].facilityType = f.type;
        }
      });

      placedFacilities.push({
        type: f.type,
        coordinates: f.coordinates,
        hits: [],
        isDestroyed: false,
      });
    }

    if (hasOverlap) {
      socket.emit('error-msg', '設施重疊，請重新調整位置！');
      return;
    }

    player.grid = freshGrid;
    player.facilities = placedFacilities;
    player.isReady = true;

    addLog(room, `指揮官 [${player.name}] 設施佈署完成，進入警戒狀態！`, 'info');

    // 檢查是否所有玩家都完成佈署
    const allDeployed = room.players.every(p => p.isReady);
    if (allDeployed) {
      room.status = 'PLAYING';
      room.roundNumber = 1;
      room.currentTurnIdx = Math.floor(Math.random() * room.players.length); // 隨機決定誰先手
      
      // 動態更新每回合的最多轟炸次數：
      // 如果存活玩家 >= 3 人，每回合可轟炸最多 2 發；若是單挑 (2人)，每回合轟炸 1 發
      const aliveCount = getAlivePlayersCount(room);
      room.maxShotsPerTurn = aliveCount > 2 ? 2 : 1;

      const firstPlayer = room.players[room.currentTurnIdx];
      addLog(room, `⚔️ 佈署完畢！海戰爆發！首發攻擊權隨機交給：[${firstPlayer.name}]`, 'system');
      addLog(room, `【第 ${room.roundNumber} 回合】現在輪到 [${firstPlayer.name}] 的回合。本回合可執行 ${room.maxShotsPerTurn} 次轟炸！`, 'system');
    }

    broadcastRoomUpdate(roomCode);
  });

  // 6. 發射導彈轟炸 (回合戰鬥)
  socket.on('fire-shots', ({ roomCode, shots }) => {
    const room = rooms[roomCode];
    if (!room) return;

    if (room.status !== 'PLAYING') {
      socket.emit('error-msg', '目前非戰鬥回合階段。');
      return;
    }

    const currentPlayer = room.players[room.currentTurnIdx];
    if (currentPlayer.id !== socket.id) {
      socket.emit('error-msg', '目前不是您的回合！');
      return;
    }

    if (currentPlayer.isEliminated) {
      socket.emit('error-msg', '您已被淘汰，無法進行攻擊。');
      return;
    }

    // 驗證轟炸目標與次數
    if (!shots || shots.length === 0 || shots.length > room.maxShotsPerTurn) {
      socket.emit('error-msg', `轟炸次數不合法，每回合可進行 1 至 ${room.maxShotsPerTurn} 次攻擊。`);
      return;
    }

    addLog(room, `🚀 [${currentPlayer.name}] 對敵方陣地發射了 ${shots.length} 枚飛彈！`, 'attack');

    const shotResults = []; // 用於記錄本輪轟炸詳情

    shots.forEach(shot => {
      const { targetId, coordinate } = shot;
      const targetPlayer = room.players.find(p => p.id === targetId);

      if (!targetPlayer) {
        addLog(room, `系統錯誤：找不到轟炸目標玩家！`, 'system');
        return;
      }

      if (targetPlayer.isEliminated) {
        addLog(room, `攻擊失效：玩家 [${targetPlayer.name}] 已經被淘汰。`, 'info');
        return;
      }

      // 檢查是否重複轟炸相同座標
      const cell = targetPlayer.grid[coordinate];
      if (!cell) {
        addLog(room, `無效座標 [${coordinate}]。`, 'info');
        return;
      }

      const wasAlreadyHit = cell.isHit;
      cell.isHit = true;

      // 紀錄攻擊歷史
      if (!currentPlayer.shotsHistory[targetId]) {
        currentPlayer.shotsHistory[targetId] = {};
      }

      let isHit = false;
      let destroyedFacilityName = null;

      if (cell.facilityType) {
        isHit = true;

        // 找到對應的設施
        const facility = targetPlayer.facilities.find(f => f.type === cell.facilityType);
        if (facility) {
          const alreadyDestroyed = facility.isDestroyed;
          
          // 將該設施所有覆蓋的座標都標記為被命中
          facility.coordinates.forEach(coord => {
            // 標註對手地圖該座標被炸過
            if (targetPlayer.grid[coord]) {
              targetPlayer.grid[coord].isHit = true;
            }
            // 標註我的攻擊歷史為 HIT
            if (!currentPlayer.shotsHistory[targetId]) {
              currentPlayer.shotsHistory[targetId] = {};
            }
            currentPlayer.shotsHistory[targetId][coord] = 'HIT';
            
            // 把座標加入設施受損 hits
            if (!facility.hits.includes(coord)) {
              facility.hits.push(coord);
            }
          });
          
          facility.isDestroyed = true;
          
          // 如果該設施之前還沒被摧毀過，這一次就算是完全擊毀了
          if (!alreadyDestroyed) {
            destroyedFacilityName = facility.type;
          }
        }
      } else {
        currentPlayer.shotsHistory[targetId][coordinate] = 'MISS';
      }

      // 產生個別戰報
      const hitStatus = isHit ? '💥 擊中' : '🌊 未擊中 (落水)';
      let logMsg = `  - 轟炸 [${targetPlayer.name}] 的 [${coordinate}]：${hitStatus}！`;
      if (destroyedFacilityName) {
        const facName = targetPlayer.facilities.find(f => f.type === destroyedFacilityName)?.type;
        const displayName = facName ? (facName === 'COMMAND' ? '防衛總部' : facName === 'DESTROYER' ? '驅逐艦' : facName === 'SUBMARINE' ? '潛水艇' : facName === 'HELIPAD' ? '直升機平台' : '雷達站') : '軍事設施';
        logMsg += ` 🚨 [${targetPlayer.name}] 的【${displayName}】被完全擊毀了！`;
      }
      addLog(room, logMsg, 'attack');

      shotResults.push({
        targetId,
        coordinate,
        isHit,
        wasAlreadyHit,
        destroyedFacilityName,
      });

      // 檢查被炸玩家是否全數設施被擊毀（即淘汰）
      if (!targetPlayer.isEliminated) {
        const allDestroyed = targetPlayer.facilities.every(f => f.isDestroyed);
        if (allDestroyed) {
          targetPlayer.isEliminated = true;
          addLog(room, `💀 警報！玩家 [${targetPlayer.name}] 的防線全面瓦解，已被淘汰！`, 'elimination');
          
          // 如果被淘汰的人剛好是當前輪到的玩家（理論上不會，但做安全防護），或者通知被淘汰者
          io.to(targetId).emit('eliminated-notification');
        }
      }
    });

    // 將本次轟炸的詳細物理結果（擊中/落水，用於前端播放音效）發回給當前回合玩家
    socket.emit('fire-results', shotResults);

    // 檢查是否有獲勝者
    const aliveCount = getAlivePlayersCount(room);
    if (aliveCount <= 1) {
      const winner = getLastAlivePlayer(room);
      room.status = 'FINISHED';
      room.winnerId = winner ? winner.id : null;
      const winnerName = winner ? winner.name : '無人';
      addLog(room, `🏆 戰鬥結束！最終的勝利者是：[${winnerName}]！🎉`, 'victory');
      broadcastRoomUpdate(roomCode);
      return;
    }

    // 遊戲尚未結束，輪到下一位玩家
    const nextIdx = getNextTurnIdx(room, room.currentTurnIdx);
    
    // 如果下一個玩家 index 繞回一圈比當前小，代表進入下一輪回合
    if (nextIdx <= room.currentTurnIdx) {
      room.roundNumber += 1;
    }
    
    room.currentTurnIdx = nextIdx;
    
    // 根據剩下存活玩家人數，動態調整下一位玩家的 maxShotsPerTurn
    room.maxShotsPerTurn = aliveCount > 2 ? 2 : 1;

    const nextPlayer = room.players[room.currentTurnIdx];
    addLog(room, `【第 ${room.roundNumber} 回合】輪到 [${nextPlayer.name}] 的回合。可轟炸 ${room.maxShotsPerTurn} 次。`, 'system');
    
    // 播放警告給即將要被輪到、且正處於警戒狀態的玩家 (選用)
    io.to(nextPlayer.id).emit('your-turn-notification');

    broadcastRoomUpdate(roomCode);
  });

  // 7. 玩家斷線處理
  socket.on('disconnect', () => {
    console.log(`用戶斷線: ${socket.id}`);
    
    // 遍歷尋找該 socket 所在的房間
    Object.keys(rooms).forEach(roomCode => {
      const room = rooms[roomCode];
      const playerIdx = room.players.findIndex(p => p.id === socket.id);
      
      if (playerIdx !== -1) {
        const player = room.players[playerIdx];
        
        if (room.status === 'LOBBY') {
          // 在大廳，直接移出
          room.players.splice(playerIdx, 1);
          addLog(room, `玩家 [${player.name}] 離開了房間`, 'info');
          
          if (room.players.length === 0) {
            delete rooms[roomCode];
            return;
          }
          // 如果房主離線，轉移房主
          if (room.hostId === socket.id) {
            room.hostId = room.players[0].id;
            addLog(room, `房主斷線，權限轉移給 [${room.players[0].name}]`, 'system');
          }
          broadcastRoomUpdate(roomCode);
        } else if (room.status === 'DEPLOYING' || room.status === 'PLAYING') {
          // 遊戲進行中斷線，將其設為淘汰
          if (!player.isEliminated) {
            player.isEliminated = true;
            addLog(room, `⚠️ 玩家 [${player.name}] 斷線離開，視同防守失敗，予以淘汰！`, 'elimination');
            
            // 檢查勝負
            const aliveCount = getAlivePlayersCount(room);
            if (aliveCount <= 1) {
              const winner = getLastAlivePlayer(room);
              room.status = 'FINISHED';
              room.winnerId = winner ? winner.id : null;
              const winnerName = winner ? winner.name : '無人';
              addLog(room, `🏆 戰鬥結束！最終的勝利者是：[${winnerName}]！🎉`, 'victory');
            } else {
              // 如果斷線的剛好是當前輪到的人，需要切換回合
              if (room.currentTurnIdx === playerIdx) {
                const nextIdx = getNextTurnIdx(room, room.currentTurnIdx);
                if (nextIdx <= room.currentTurnIdx) {
                  room.roundNumber += 1;
                }
                room.currentTurnIdx = nextIdx;
                // 更新次數
                room.maxShotsPerTurn = aliveCount > 2 ? 2 : 1;
                const nextPlayer = room.players[room.currentTurnIdx];
                addLog(room, `【第 ${room.roundNumber} 回合】輪到 [${nextPlayer.name}] 的回合。可轟炸 ${room.maxShotsPerTurn} 次。`, 'system');
              }
            }
            broadcastRoomUpdate(roomCode);
          }
        } else if (room.status === 'FINISHED') {
          // 已經結束了，移除玩家即可，若空了就刪除房間
          room.players.splice(playerIdx, 1);
          if (room.players.length === 0) {
            delete rooms[roomCode];
          } else {
            broadcastRoomUpdate(roomCode);
          }
        }
      }
    });
  });

  // 8. 重設房間 (重新開局，保持在大廳)
  socket.on('restart-game', ({ roomCode }) => {
    const room = rooms[roomCode];
    if (!room) return;

    if (room.hostId !== socket.id) {
      socket.emit('error-msg', '只有房主能重新啟動遊戲。');
      return;
    }

    room.status = 'LOBBY';
    room.winnerId = null;
    room.currentTurnIdx = 0;
    room.roundNumber = 1;
    room.logs = [];

    // 重設所有玩家資料
    room.players.forEach(p => {
      p.isReady = false;
      p.isEliminated = false;
      p.grid = createEmptyGrid();
      p.facilities = [];
      p.shotsHistory = {};
    });

    addLog(room, `房主重新開始了局賽！所有指揮官已回到戰略大廳。`, 'system');
    broadcastRoomUpdate(roomCode);
  });
});

// 前端 SPA 路由回退，保證 Refresh 頁面能正常顯示
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

httpServer.listen(PORT, () => {
  console.log(`單一服務器已啟動，監聽埠口: ${PORT}`);
});
