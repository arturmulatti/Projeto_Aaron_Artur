import { TILE_SIZE, TILE_TYPES, isSolidTile } from "./map.js";
import { fetchRivalPokemons } from "./api.js";

let animationFrameId = null;
let activeKeyDownHandler = null;
let activeKeyUpHandler = null;

const POWERUP_BOMB = 4;
const POWERUP_RANGE = 5;

export async function startGame({ map, character }) {
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const scoreEl = document.getElementById("hud-score");

  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  if (activeKeyDownHandler)
    window.removeEventListener("keydown", activeKeyDownHandler);
  if (activeKeyUpHandler)
    window.removeEventListener("keyup", activeKeyUpHandler);

  let score = 0;
  let gameState = "PLAYING"; // "PLAYING" | "DYING" | "VICTORY" | "GAMEOVER"
  let deathOverlayTimer = 0;
  scoreEl.textContent = "0";

  function addScore(points) {
    score += points;
    scoreEl.textContent = String(score);
  }

  function triggerGameOver() {
    if (gameState !== "PLAYING") return;
    gameState = "DYING";
    deathOverlayTimer = 500;
  }

  // Sprite do jogador
  const playerImg = new Image();
  let spriteFailed = !character?.sprite;
  if (character?.sprite) {
    playerImg.onerror = () => {
      spriteFailed = true;
    };
    playerImg.src = character.sprite;
  }

  const bonusCode = character?.bonus?.code || "BALANCED";

  const player = {
    x: 1 * TILE_SIZE,
    y: 1 * TILE_SIZE,
    speed: bonusCode === "SPEED_UP" ? 3.8 : 3.0,
    maxBombs: bonusCode === "BOMB_UP" ? 2 : 1,
    bombRange: bonusCode === "RANGE_UP" ? 2 : 1,
    passableBombs: new Set(),
  };

  // 3 Oponentes Pokémon nos demais cantos da arena
  const enemies = [
    {
      x: 13 * TILE_SIZE,
      y: 1 * TILE_SIZE,
      dir: "LEFT",
      speed: 1.8,
      color: "#ef4444",
      img: null,
      bombCooldown: 3500,
      activeBombs: 0,
      maxBombs: 1,
      bombRange: 1,
      passableBombs: new Set(),
    },
    {
      x: 1 * TILE_SIZE,
      y: 11 * TILE_SIZE,
      dir: "RIGHT",
      speed: 1.8,
      color: "#3b82f6",
      img: null,
      bombCooldown: 4500,
      activeBombs: 0,
      maxBombs: 1,
      bombRange: 1,
      passableBombs: new Set(),
    },
    {
      x: 13 * TILE_SIZE,
      y: 11 * TILE_SIZE,
      dir: "UP",
      speed: 1.8,
      color: "#22c55e",
      img: null,
      bombCooldown: 5500,
      activeBombs: 0,
      maxBombs: 1,
      bombRange: 1,
      passableBombs: new Set(),
    },
  ];

  // Carrega os sprites dos 3 Pokémon rivais da PokéAPI em paralelo
  async function loadEnemySprites() {
    const rivals = await fetchRivalPokemons(character?.name);

    const promises = rivals.map((rival, idx) => {
      return new Promise((resolve) => {
        if (!enemies[idx] || !rival.sprite) {
          resolve();
          return;
        }

        const img = new Image();

        img.onload = () => {
          enemies[idx].img = img;
          resolve();
        };

        img.onerror = () => {
          console.error(`Erro ao carregar imagem de ${rival.name}`);
          resolve();
        };

        img.src = rival.sprite;
      });
    });

    await Promise.all(promises);
  }
  function collectEnemyPowerUp(enemy) {
    const eCol = Math.floor((enemy.x + TILE_SIZE / 2) / TILE_SIZE);
    const eRow = Math.floor((enemy.y + TILE_SIZE / 2) / TILE_SIZE);

    const tile = map[eRow]?.[eCol];

    if (tile === POWERUP_BOMB) {
      map[eRow][eCol] = TILE_TYPES.EMPTY;
      enemy.maxBombs += 1;
    } else if (tile === POWERUP_RANGE) {
      map[eRow][eCol] = TILE_TYPES.EMPTY;
      enemy.bombRange += 1;
    }
  }

  const bombs = [];
  const explosions = [];
  const keys = {};
  let nextBombId = 1;

  // --- CONTROLOS DE TECLADO ---
  activeKeyDownHandler = (e) => {
    const code = e.code;
    if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(
        code,
      )
    ) {
      e.preventDefault();
    }
    keys[code] = true;

    if (code === "Space" && gameState === "PLAYING") {
      placePlayerBomb();
    }
  };

  activeKeyUpHandler = (e) => {
    keys[e.code] = false;
  };

  window.addEventListener("keydown", activeKeyDownHandler);
  window.addEventListener("keyup", activeKeyUpHandler);

  // --- VERIFICAÇÃO EXATA DE SOBREPOSIÇÃO ENTRE CORPO E BOMBA ---
  function entityOverlapsBomb(entity, bomb, pad = 7) {
    const eLeft = entity.x + pad;
    const eRight = entity.x + TILE_SIZE - pad;
    const eTop = entity.y + pad;
    const eBottom = entity.y + TILE_SIZE - pad;

    const bLeft = bomb.col * TILE_SIZE;
    const bRight = bLeft + TILE_SIZE;
    const bTop = bomb.row * TILE_SIZE;
    const bBottom = bTop + TILE_SIZE;

    return eLeft < bRight && eRight > bLeft && eTop < bBottom && eBottom > bTop;
  }

  function syncPassableBombs(entity, pad = 7) {
    for (const bombId of [...entity.passableBombs]) {
      const bomb = bombs.find((b) => b.id === bombId);
      if (!bomb || !entityOverlapsBomb(entity, bomb, pad)) {
        entity.passableBombs.delete(bombId);
      }
    }
  }

  function isCellBlocked(row, col, ignoreBombSet = null) {
    if (isSolidTile(map, row, col)) return true;

    const bomb = bombs.find((b) => b.row === row && b.col === col);
    if (bomb) {
      if (ignoreBombSet && ignoreBombSet.has(bomb.id)) return false;
      return true;
    }
    return false;
  }

  function canOccupy(x, y, pad = 7, ignoreBombSet = null) {
    const left = x + pad;
    const right = x + TILE_SIZE - pad - 1;
    const top = y + pad;
    const bottom = y + TILE_SIZE - pad - 1;

    const corners = [
      [Math.floor(top / TILE_SIZE), Math.floor(left / TILE_SIZE)],
      [Math.floor(top / TILE_SIZE), Math.floor(right / TILE_SIZE)],
      [Math.floor(bottom / TILE_SIZE), Math.floor(left / TILE_SIZE)],
      [Math.floor(bottom / TILE_SIZE), Math.floor(right / TILE_SIZE)],
    ];

    return corners.every(([r, c]) => !isCellBlocked(r, c, ignoreBombSet));
  }

  // --- MAPA DE PERIGO PARA A IA DOS OPONENTES ---
  function getDangerCells(extraBomb = null) {
    const danger = new Set();
    const allBombs = extraBomb ? [...bombs, extraBomb] : bombs;
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];

    for (const b of allBombs) {
      danger.add(`${b.row},${b.col}`);
      for (const [dr, dc] of dirs) {
        for (let step = 1; step <= b.range; step++) {
          const r = b.row + dr * step;
          const c = b.col + dc * step;
          if (r < 0 || r >= map.length || c < 0 || c >= map[0].length) break;
          const tile = map[r][c];
          if (tile === TILE_TYPES.WALL) break;
          danger.add(`${r},${c}`);
          if (
            tile === TILE_TYPES.DESTRUCTIBLE ||
            tile === TILE_TYPES.HIDDEN_POWERUP
          )
            break;
        }
      }
    }

    for (const exp of explosions) {
      for (const cell of exp.cells) {
        danger.add(`${cell.row},${cell.col}`);
      }
    }

    return danger;
  }

  // Procura via BFS o primeiro passo em direção à casa segura mais próxima
  function findSafeStep(startRow, startCol, dangerSet, simulatedBomb = null) {
    const dirList = [
      { name: "UP", dr: -1, dc: 0 },
      { name: "DOWN", dr: 1, dc: 0 },
      { name: "LEFT", dr: 0, dc: -1 },
      { name: "RIGHT", dr: 0, dc: 1 },
    ];

    const queue = [{ row: startRow, col: startCol, firstDir: null, dist: 0 }];
    const visited = new Set([`${startRow},${startCol}`]);

    while (queue.length > 0) {
      const curr = queue.shift();

      if (curr.dist > 0 && !dangerSet.has(`${curr.row},${curr.col}`)) {
        return curr.firstDir;
      }

      if (curr.dist >= 7) continue;

      for (const d of dirList) {
        const nr = curr.row + d.dr;
        const nc = curr.col + d.dc;
        const key = `${nr},${nc}`;
        if (visited.has(key)) continue;

        const isSimulatedBombCell =
          simulatedBomb && simulatedBomb.row === nr && simulatedBomb.col === nc;
        if (isSimulatedBombCell || isCellBlocked(nr, nc)) continue;

        visited.add(key);
        queue.push({
          row: nr,
          col: nc,
          firstDir: curr.firstDir || d.name,
          dist: curr.dist + 1,
        });
      }
    }

    return null;
  }

  // --- MOVIMENTAÇÃO DO JOGADOR ---
  function updatePlayer() {
    let dx = 0;
    let dy = 0;

    if (keys["ArrowUp"] || keys["KeyW"]) dy -= player.speed;
    if (keys["ArrowDown"] || keys["KeyS"]) dy += player.speed;
    if (keys["ArrowLeft"] || keys["KeyA"]) dx -= player.speed;
    if (keys["ArrowRight"] || keys["KeyD"]) dx += player.speed;

    if (dx !== 0) {
      if (canOccupy(player.x + dx, player.y, 7, player.passableBombs)) {
        player.x += dx;
      } else {
        const centerRow = Math.floor((player.y + TILE_SIZE / 2) / TILE_SIZE);
        const targetY = centerRow * TILE_SIZE;
        const diffY = targetY - player.y;
        if (Math.abs(diffY) > 1 && Math.abs(diffY) <= 24) {
          player.y +=
            Math.sign(diffY) * Math.min(player.speed, Math.abs(diffY));
        }
      }
    }

    if (dy !== 0) {
      if (canOccupy(player.x, player.y + dy, 7, player.passableBombs)) {
        player.y += dy;
      } else {
        const centerCol = Math.floor((player.x + TILE_SIZE / 2) / TILE_SIZE);
        const targetX = centerCol * TILE_SIZE;
        const diffX = targetX - player.x;
        if (Math.abs(diffX) > 1 && Math.abs(diffX) <= 24) {
          player.x +=
            Math.sign(diffX) * Math.min(player.speed, Math.abs(diffX));
        }
      }
    }

    syncPassableBombs(player, 7);

    const pCol = Math.floor((player.x + TILE_SIZE / 2) / TILE_SIZE);
    const pRow = Math.floor((player.y + TILE_SIZE / 2) / TILE_SIZE);
    const tile = map[pRow]?.[pCol];

    if (tile === POWERUP_BOMB) {
      map[pRow][pCol] = TILE_TYPES.EMPTY;
      player.maxBombs += 1;
      addScore(100);
    } else if (tile === POWERUP_RANGE) {
      map[pRow][pCol] = TILE_TYPES.EMPTY;
      player.bombRange += 1;
      addScore(100);
    }
  }

  // --- BOMBAS E EXPLOSÕES ---
  function spawnBomb({ row, col, range, ownerType, ownerRef }) {
    if (bombs.some((b) => b.row === row && b.col === col)) return null;

    const id = nextBombId++;
    const bomb = {
      id,
      row,
      col,
      range,
      ownerType,
      ownerRef,
      timer: 2800,
    };
    bombs.push(bomb);
    ownerRef.passableBombs.add(id);
    if (ownerType === "ENEMY") {
      ownerRef.activeBombs += 1;
    }
    return bomb;
  }

  function placePlayerBomb() {
    const playerBombsCount = bombs.filter(
      (b) => b.ownerType === "PLAYER",
    ).length;
    if (playerBombsCount >= player.maxBombs) return;

    const col = Math.floor((player.x + TILE_SIZE / 2) / TILE_SIZE);
    const row = Math.floor((player.y + TILE_SIZE / 2) / TILE_SIZE);

    spawnBomb({
      row,
      col,
      range: player.bombRange,
      ownerType: "PLAYER",
      ownerRef: player,
    });
  }

  function detonateBomb(bomb) {
    const index = bombs.indexOf(bomb);
    if (index === -1) return;
    bombs.splice(index, 1);

    if (bomb.ownerType === "ENEMY" && bomb.ownerRef) {
      bomb.ownerRef.activeBombs = Math.max(0, bomb.ownerRef.activeBombs - 1);
    }

    const affectedCells = [{ row: bomb.row, col: bomb.col }];
    const directions = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];

    for (const [dRow, dCol] of directions) {
      for (let step = 1; step <= bomb.range; step++) {
        const r = bomb.row + dRow * step;
        const c = bomb.col + dCol * step;

        if (r < 0 || r >= map.length || c < 0 || c >= map[0].length) break;

        const tile = map[r][c];
        if (tile === TILE_TYPES.WALL) break;

        affectedCells.push({ row: r, col: c });

        const chainBomb = bombs.find((b) => b.row === r && b.col === c);
        if (chainBomb) {
          detonateBomb(chainBomb);
        }

        if (tile === TILE_TYPES.DESTRUCTIBLE) {
          map[r][c] = TILE_TYPES.EMPTY;
          if (bomb.ownerType === "PLAYER") addScore(20);
          break;
        } else if (tile === TILE_TYPES.HIDDEN_POWERUP) {
          map[r][c] = Math.random() < 0.5 ? POWERUP_BOMB : POWERUP_RANGE;
          if (bomb.ownerType === "PLAYER") addScore(30);
          break;
        }
      }
    }

    explosions.push({
      cells: affectedCells,
      timer: 500,
    });
  }

  function updateBombsAndExplosions(dt) {
    for (let i = bombs.length - 1; i >= 0; i--) {
      bombs[i].timer -= dt;
      if (bombs[i].timer <= 0) {
        detonateBomb(bombs[i]);
      }
    }

    const pCol = Math.floor((player.x + TILE_SIZE / 2) / TILE_SIZE);
    const pRow = Math.floor((player.y + TILE_SIZE / 2) / TILE_SIZE);

    for (let i = explosions.length - 1; i >= 0; i--) {
      const exp = explosions[i];
      exp.timer -= dt;

      if (exp.cells.some((c) => c.row === pRow && c.col === pCol)) {
        triggerGameOver();
      }

      for (let j = enemies.length - 1; j >= 0; j--) {
        const eCol = Math.floor((enemies[j].x + TILE_SIZE / 2) / TILE_SIZE);
        const eRow = Math.floor((enemies[j].y + TILE_SIZE / 2) / TILE_SIZE);
        if (exp.cells.some((c) => c.row === eRow && c.col === eCol)) {
          enemies.splice(j, 1);
          addScore(200);
        }
      }

      if (exp.timer <= 0) {
        explosions.splice(i, 1);
      }
    }

    if (enemies.length === 0 && gameState === "PLAYING") {
      addScore(500);
      gameState = "VICTORY";
    }
  }

  // --- INIMIGOS POKÉMON COM IA DE FUGA E ATAQUE ---
  function moveEntityAligned(entity, dir, pad = 6) {
    const dirVectors = {
      UP: [0, -1],
      DOWN: [0, 1],
      LEFT: [-1, 0],
      RIGHT: [1, 0],
    };
    const [vx, vy] = dirVectors[dir];
    const centerCol = Math.floor((entity.x + TILE_SIZE / 2) / TILE_SIZE);
    const centerRow = Math.floor((entity.y + TILE_SIZE / 2) / TILE_SIZE);

    // Alinha suavemente ao corredor para nunca prender nas quinas ao fugir
    if (vx !== 0) {
      const targetY = centerRow * TILE_SIZE;
      const diffY = targetY - entity.y;
      if (Math.abs(diffY) > 1) {
        entity.y += Math.sign(diffY) * Math.min(entity.speed, Math.abs(diffY));
      }
    } else if (vy !== 0) {
      const targetX = centerCol * TILE_SIZE;
      const diffX = targetX - entity.x;
      if (Math.abs(diffX) > 1) {
        entity.x += Math.sign(diffX) * Math.min(entity.speed, Math.abs(diffX));
      }
    }

    const nextX = entity.x + vx * entity.speed;
    const nextY = entity.y + vy * entity.speed;

    if (canOccupy(nextX, nextY, pad, entity.passableBombs)) {
      entity.x = nextX;
      entity.y = nextY;
      return true;
    }
    return false;
  }

  function updateEnemies(dt) {
    const dirVectors = {
      UP: [0, -1],
      DOWN: [0, 1],
      LEFT: [-1, 0],
      RIGHT: [1, 0],
    };
    const allDirs = ["UP", "DOWN", "LEFT", "RIGHT"];

    const pCol = Math.floor((player.x + TILE_SIZE / 2) / TILE_SIZE);
    const pRow = Math.floor((player.y + TILE_SIZE / 2) / TILE_SIZE);

    for (const enemy of enemies) {
      enemy.bombCooldown -= dt;
      syncPassableBombs(enemy, 6);

      // Verifica se o NPC está sobre algum Power-up
      collectEnemyPowerUp(enemy);

      const eCol = Math.floor((enemy.x + TILE_SIZE / 2) / TILE_SIZE);
      const eRow = Math.floor((enemy.y + TILE_SIZE / 2) / TILE_SIZE);
      const dangerSet = getDangerCells();
      const inDanger = dangerSet.has(`${eRow},${eCol}`);

      // 1. PRIORIDADE MÁXIMA: Fugir se estiver na linha de explosão de alguma bomba
      if (inDanger) {
        const escapeDir = findSafeStep(eRow, eCol, dangerSet);
        if (escapeDir) {
          enemy.dir = escapeDir;
          moveEntityAligned(enemy, enemy.dir, 6);
        }
        continue;
      }

      // 2. ATAQUE SEGURO: Só planta bomba se existir rota de fuga fora da cruz
      if (enemy.bombCooldown <= 0 && enemy.activeBombs < enemy.maxBombs) {
        const hasTargetNearby = allDirs.some((d) => {
          const [dx, dy] = dirVectors[d];
          const adjTile = map[eRow + dy]?.[eCol + dx];
          const isDestructible =
            adjTile === TILE_TYPES.DESTRUCTIBLE ||
            adjTile === TILE_TYPES.HIDDEN_POWERUP;
          const isPlayerNear =
            Math.abs(eRow - pRow) + Math.abs(eCol - pCol) <= 2;
          return isDestructible || isPlayerNear;
        });

        if (hasTargetNearby) {
          const simulatedBomb = {
            row: eRow,
            col: eCol,
            range: enemy.bombRange,
          };
          const futureDanger = getDangerCells(simulatedBomb);
          const escapeDir = findSafeStep(
            eRow,
            eCol,
            futureDanger,
            simulatedBomb,
          );

          if (escapeDir) {
            const placed = spawnBomb({
              row: eRow,
              col: eCol,
              range: enemy.bombRange,
              ownerType: "ENEMY",
              ownerRef: enemy,
            });
            if (placed) {
              enemy.bombCooldown = 4500;
              enemy.dir = escapeDir;
              moveEntityAligned(enemy, enemy.dir, 6);
              continue;
            }
          }
        }
      }

      // 3. PATRULHA SEGURA: Não entra em casas ameaçadas por bombas ativas
      const [vx, vy] = dirVectors[enemy.dir];
      const nextStepCol = Math.floor(
        (enemy.x + TILE_SIZE / 2 + vx * 26) / TILE_SIZE,
      );
      const nextStepRow = Math.floor(
        (enemy.y + TILE_SIZE / 2 + vy * 26) / TILE_SIZE,
      );
      const nextCellIsDangerous = dangerSet.has(
        `${nextStepRow},${nextStepCol}`,
      );

      if (!nextCellIsDangerous && moveEntityAligned(enemy, enemy.dir, 6)) {
        // Continua na mesma direção
      } else {
        const safeFreeDirs = allDirs.filter((d) => {
          const [tx, ty] = dirVectors[d];
          const tr = eRow + ty;
          const tc = eCol + tx;
          return (
            !dangerSet.has(`${tr},${tc}`) &&
            !isCellBlocked(tr, tc, enemy.passableBombs)
          );
        });

        if (safeFreeDirs.length > 0) {
          enemy.dir =
            safeFreeDirs[Math.floor(Math.random() * safeFreeDirs.length)];
        }
      }
    }
  }

  // --- RENDERIZAÇÃO 2.5D ---
  function drawFloorAndItems() {
    for (let row = 0; row < map.length; row++) {
      for (let col = 0; col < map[row].length; col++) {
        const x = col * TILE_SIZE;
        const y = row * TILE_SIZE;
        const tile = map[row][col];

        ctx.fillStyle = (row + col) % 2 === 0 ? "#86efac" : "#4ade80";
        ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);
        ctx.strokeStyle = "rgba(22, 101, 52, 0.12)";
        ctx.strokeRect(x, y, TILE_SIZE, TILE_SIZE);

        if (tile === POWERUP_BOMB || tile === POWERUP_RANGE) {
          const cx = x + TILE_SIZE / 2;
          const cy = y + TILE_SIZE / 2;

          ctx.fillStyle = "rgba(0,0,0,0.22)";
          ctx.beginPath();
          ctx.ellipse(cx, cy + 13, 13, 5, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = tile === POWERUP_BOMB ? "#2563eb" : "#dc2626";
          ctx.beginPath();
          ctx.arc(cx, cy, 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#f8fafc";
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = "#fff";
          ctx.font = "bold 11px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(tile === POWERUP_BOMB ? "+B" : "+F", cx, cy + 4);
        }
      }
    }
  }

  function draw25DWall(x, y) {
    const depth = 10;
    ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
    ctx.fillRect(x + 3, y + 6, TILE_SIZE, TILE_SIZE - 4);

    ctx.fillStyle = "#334155";
    ctx.fillRect(x, y + TILE_SIZE - depth, TILE_SIZE, depth);

    ctx.fillStyle = "#64748b";
    ctx.fillRect(x, y - depth, TILE_SIZE, TILE_SIZE);

    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 1, y - depth + 1, TILE_SIZE - 2, TILE_SIZE - 2);
  }

  function draw25DBush(x, y, hasItem) {
    const depth = 8;
    ctx.fillStyle = "rgba(15, 23, 42, 0.24)";
    ctx.beginPath();
    ctx.ellipse(
      x + TILE_SIZE / 2 + 2,
      y + TILE_SIZE - 3,
      20,
      7,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.fillStyle = "#15803d";
    ctx.beginPath();
    ctx.roundRect(x + 3, y + 4, TILE_SIZE - 6, TILE_SIZE - 6, 8);
    ctx.fill();

    ctx.fillStyle = "#16a34a";
    ctx.beginPath();
    ctx.roundRect(x + 3, y - depth, TILE_SIZE - 6, TILE_SIZE - 6, 8);
    ctx.fill();

    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.arc(x + 16, y - depth + 14, 8, 0, Math.PI * 2);
    ctx.arc(x + 31, y - depth + 16, 7, 0, Math.PI * 2);
    ctx.fill();

    if (hasItem) {
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(x + 24, y - depth + 22, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function draw25DPokeballBomb(bomb) {
    const cx = bomb.col * TILE_SIZE + TILE_SIZE / 2;
    const cy = bomb.row * TILE_SIZE + TILE_SIZE / 2 - 3;
    const pulse = Math.sin(bomb.timer / 85) * 2.2;
    const r = 15 + pulse;

    ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + 16, r * 0.9, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI);
    ctx.fill();

    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.stroke();

    ctx.fillStyle = bomb.timer < 800 ? "#facc15" : "#ffffff";
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  function drawPokemonSprite(entity, img, fallbackColor) {
    const cx = entity.x + TILE_SIZE / 2;
    const footY = entity.y + TILE_SIZE - 4;

    ctx.fillStyle = "rgba(15, 23, 42, 0.3)";
    ctx.beginPath();
    ctx.ellipse(cx, footY, 16, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(
        img,
        entity.x - 6,
        entity.y - 12,
        TILE_SIZE + 12,
        TILE_SIZE + 12,
      );
    } else {
      ctx.fillStyle = fallbackColor;
      ctx.beginPath();
      ctx.arc(cx, entity.y + TILE_SIZE / 2 - 4, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  function drawScene25D() {
    const renderQueue = [];

    for (let row = 0; row < map.length; row++) {
      for (let col = 0; col < map[row].length; col++) {
        const tile = map[row][col];
        if (tile === TILE_TYPES.WALL) {
          renderQueue.push({
            sortY: (row + 1) * TILE_SIZE,
            draw: () => draw25DWall(col * TILE_SIZE, row * TILE_SIZE),
          });
        } else if (
          tile === TILE_TYPES.DESTRUCTIBLE ||
          tile === TILE_TYPES.HIDDEN_POWERUP
        ) {
          renderQueue.push({
            sortY: (row + 1) * TILE_SIZE,
            draw: () =>
              draw25DBush(
                col * TILE_SIZE,
                row * TILE_SIZE,
                tile === TILE_TYPES.HIDDEN_POWERUP,
              ),
          });
        }
      }
    }

    for (const bomb of bombs) {
      renderQueue.push({
        sortY: (bomb.row + 1) * TILE_SIZE - 2,
        draw: () => draw25DPokeballBomb(bomb),
      });
    }

    for (const enemy of enemies) {
      renderQueue.push({
        sortY: enemy.y + TILE_SIZE,
        draw: () => drawPokemonSprite(enemy, enemy.img, enemy.color),
      });
    }

    renderQueue.push({
      sortY: player.y + TILE_SIZE,
      draw: () =>
        drawPokemonSprite(player, spriteFailed ? null : playerImg, "#ef4444"),
    });

    renderQueue.sort((a, b) => a.sortY - b.sortY);
    for (const item of renderQueue) {
      item.draw();
    }

    for (const exp of explosions) {
      for (const cell of exp.cells) {
        const x = cell.col * TILE_SIZE;
        const y = cell.row * TILE_SIZE;
        ctx.fillStyle = "rgba(249, 115, 22, 0.85)";
        ctx.fillRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 4);
        ctx.fillStyle = "rgba(254, 240, 138, 0.92)";
        ctx.fillRect(x + 10, y + 10, TILE_SIZE - 20, TILE_SIZE - 20);
      }
    }
  }

  function drawEndOverlay() {
    if (gameState !== "VICTORY" && gameState !== "GAMEOVER") return;

    ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = gameState === "VICTORY" ? "#4ade80" : "#f87171";
    ctx.font = "bold 36px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      gameState === "VICTORY" ? "VITÓRIA!" : "FIM DE JOGO!",
      canvas.width / 2,
      canvas.height / 2 - 20,
    );

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "18px sans-serif";
    ctx.fillText(
      `Pontuação final: ${score} — Clica em "Sair / Salvar" para registar no Ranking`,
      canvas.width / 2,
      canvas.height / 2 + 24,
    );
  }

  // --- LOOP PRINCIPAL ---
  let lastTime = performance.now();

  function gameLoop(now) {
    const dt = now - lastTime;
    lastTime = now;

    if (gameState === "PLAYING") {
      updatePlayer();
      updateBombsAndExplosions(dt);
      updateEnemies(dt);
    } else if (gameState === "DYING") {
      updateBombsAndExplosions(dt);
      deathOverlayTimer -= dt;
      if (deathOverlayTimer <= 0) {
        gameState = "GAMEOVER";
      }
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawFloorAndItems();
    drawScene25D();
    drawEndOverlay();

    animationFrameId = requestAnimationFrame(gameLoop);
  }

  await loadEnemySprites();

  requestAnimationFrame(gameLoop);
}
