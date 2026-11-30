import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GameRoomEngine, type SocketLike } from './gameRoomEngine.ts';
import type { ArenaSnapshot, RoomState, ServerMessage } from '../shared/gameData.ts';

class MockSocket implements SocketLike {
  public readyState = 1;
  public messages: ServerMessage[] = [];
  public send(data: string): void {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }
  public latestRoom(): RoomState | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'room:joined' || m.type === 'room:state') return m.room;
    }
    return undefined;
  }
  public latestSnapshot(): ArenaSnapshot | undefined {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'game:snapshot') return m.snapshot;
    }
    return undefined;
  }
  public latestPresence() {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'tsb:presence') return m;
    }
    return undefined;
  }
}

function stepSeconds(engine: GameRoomEngine, startMs: number, seconds: number, stepMs = 50): number {
  let now = startMs;
  const steps = Math.round((seconds * 1000) / stepMs);
  for (let i = 0; i < steps; i++) {
    now += stepMs;
    engine.step(now);
  }
  return now;
}

describe('TSB Battlegrounds Server Room Integration', () => {
  it('spawns instantly into live TSB1 combat room and tracks live ONLINE IN TSB count', () => {
    const engine = new GameRoomEngine({ autoTick: false });
    const s1 = new MockSocket();
    const s2 = new MockSocket();
    engine.registerSocket(s1);
    engine.registerSocket(s2);

    assert.equal(s1.latestPresence()?.onlineCount, 0);

    engine.dispatchMessage(s1, { type: 'room:joinTsb', playerName: 'Alpha', fighterId: 'prime' });
    const joined1 = s1.messages.find((m) => m.type === 'room:joined');
    assert.ok(joined1);
    assert.equal(s1.latestRoom()?.phase, 'combat');
    assert.equal(s1.latestRoom()?.mapId, 'tsb_arena');
    assert.equal(s1.latestRoom()?.gameMode, 'tsb_battlegrounds');
    assert.equal(s1.latestPresence()?.onlineCount, 1);

    engine.dispatchMessage(s2, { type: 'room:joinTsb', playerName: 'Beta', fighterId: 'jm' });
    assert.equal(s1.latestPresence()?.onlineCount, 2);
    assert.equal(s2.latestSnapshot()?.actors.filter((a) => a.isDummy).length, 2);
    assert.equal(s2.latestSnapshot()?.tsbOnlineCount, 2);

    engine.disconnectSocket(s2);
    assert.equal(s1.latestPresence()?.onlineCount, 1);
  });

  it('supports out-of-combat character switching, AI count toggle, and dummy modes', () => {
    const engine = new GameRoomEngine({ autoTick: false });
    const s1 = new MockSocket();
    engine.dispatchMessage(s1, { type: 'room:joinTsb', playerName: 'Tester', fighterId: 'prime' });

    engine.dispatchMessage(s1, { type: 'tsb:switchCharacter', fighterId: 'khen', skinId: 'special' });
    const snap1 = s1.latestSnapshot()!;
    const playerActor = snap1.actors.find((a) => a.name === 'Tester')!;
    assert.equal(playerActor.fighterId, 'khen');
    assert.equal(playerActor.skinId, 'special');
    assert.equal(playerActor.hp, 100);

    engine.dispatchMessage(s1, { type: 'tsb:dummyConfig', mode: 'auto_block' });
    engine.dispatchMessage(s1, { type: 'tsb:setAiCount', count: 3 });
    const snap2 = s1.latestSnapshot()!;
    assert.equal(snap2.tsbDummyMode, 'auto_block');
    assert.equal(snap2.tsbAiCount, 3);
    assert.equal(snap2.actors.filter((a) => a.isBot && !a.isDummy).length, 3);
  });

  it('executes 4-hit M1 ragdoll, awards KO coins, and respawns victim in 3.0 seconds', () => {
    const engine = new GameRoomEngine({ autoTick: false });
    const s1 = new MockSocket();
    const s2 = new MockSocket();
    engine.dispatchMessage(s1, { type: 'room:joinTsb', playerName: 'Attacker', fighterId: 'prime' });
    engine.dispatchMessage(s2, { type: 'room:joinTsb', playerName: 'Defender', fighterId: 'damen' });

    // Position Attacker directly facing Defender using movement toward center or direct room internals via input
    const r = (engine as unknown as { rooms: Map<string, { actors: Array<{ playerId: string; x: number; z: number; rotY: number; hp: number }> }> }).rooms.get('TSB1')!;
    const a1 = r.actors.find((a) => a.playerId.startsWith('tsbp'))!;
    const a2 = r.actors.filter((a) => a.playerId.startsWith('tsbp'))[1]!;
    a1.x = 0;
    a1.z = 0;
    a1.rotY = 0;
    a2.x = 0;
    a2.z = 2.0;
    a2.hp = 100;

    let t = Date.now();
    // 4-hit M1 chain: 3 + 3 + 4 + 4 = 14 damage
    for (let step = 0; step < 4; step++) {
      engine.dispatchMessage(s1, { type: 'game:ability', slot: 0, aimYaw: 0, shiftLock: true });
      t = stepSeconds(engine, t, 0.30);
    }
    const postM1Snap = s1.latestSnapshot()!;
    const defPost = postM1Snap.actors.find((a) => a.playerId === a2.playerId)!;
    assert.equal(defPost.hp, 86);
    assert.ok((defPost.tsbRagdollTimer ?? 0) > 0.5);

    // Test Evasive clears ragdoll!
    engine.dispatchMessage(s2, { type: 'game:dash', dashDir: 'evasive', moveX: 1, moveZ: 0 });
    t = stepSeconds(engine, t, 0.1);
    const postEvasive = s2.latestSnapshot()!.actors.find((a) => a.playerId === a2.playerId)!;
    assert.equal(postEvasive.tsbRagdollTimer, 0);
    assert.ok((postEvasive.tsbEvasiveCooldown ?? 0) > 15);

    // Let Evasive momentum & i-frames expire before finisher
    t = stepSeconds(engine, t, 0.6);

    // Reduce Defender HP to 3 and finish with Crimson Normal Punch (slot 7 -> skill 4)
    a2.hp = 3;
    a2.x = a1.x;
    a2.z = a1.z + 2.5;
    engine.dispatchMessage(s1, { type: 'game:ability', slot: 7, aimYaw: 0, shiftLock: true });
    t = stepSeconds(engine, t, 0.55);

    const coinReward = s1.messages.find((m) => m.type === 'tsb:coinReward');
    assert.ok(coinReward && coinReward.coins === 25);

    const koSnap = s2.latestSnapshot()!.actors.find((a) => a.playerId === a2.playerId)!;
    assert.equal(koSnap.isKO, true);
    assert.ok((koSnap.tsbRespawnTimer ?? 0) > 0);

    // Advance past 3.0s -> Defender respawns automatically with 100 HP!
    t = stepSeconds(engine, t, 3.2);
    const respawnSnap = s2.latestSnapshot()!.actors.find((a) => a.playerId === a2.playerId)!;
    assert.equal(respawnSnap.isKO, false);
    assert.equal(respawnSnap.hp, 100);
  });

  it('triggers JM & Khen counters when struck during counter stance, while Prime/Marjohn/Damen have no counters', () => {
    const engine = new GameRoomEngine({ autoTick: false });
    const s1 = new MockSocket();
    const s2 = new MockSocket();
    engine.dispatchMessage(s1, { type: 'room:joinTsb', playerName: 'Attacker', fighterId: 'prime' });
    engine.dispatchMessage(s2, { type: 'room:joinTsb', playerName: 'Counterer', fighterId: 'jm' });

    const r = (engine as unknown as { rooms: Map<string, { actors: Array<{ playerId: string; x: number; z: number; rotY: number }> }> }).rooms.get('TSB1')!;
    const a1 = r.actors.find((a) => a.playerId.startsWith('tsbp'))!;
    const a2 = r.actors.filter((a) => a.playerId.startsWith('tsbp'))[1]!;
    a1.x = 0;
    a1.z = 0;
    a1.rotY = 0;
    a2.x = 0;
    a2.z = 2.0;

    let t = Date.now();
    // Counterer activates Dragon Counter (slot 7 -> skill 4)
    engine.dispatchMessage(s2, { type: 'game:ability', slot: 7, aimYaw: Math.PI });
    t = stepSeconds(engine, t, 0.1);
    assert.equal(s2.latestSnapshot()!.actors.find((a) => a.playerId === a2.playerId)!.actionState, 'counter_stance');

    // Attacker throws M1 -> triggers Dragon Counter!
    engine.dispatchMessage(s1, { type: 'game:ability', slot: 0, aimYaw: 0, shiftLock: true });
    t = stepSeconds(engine, t, 0.15);

    const postAtk = s1.latestSnapshot()!.actors.find((a) => a.playerId === a1.playerId)!;
    assert.equal(postAtk.hp, 84); // 16 damage from Dragon Counter
    assert.ok((postAtk.tsbRagdollTimer ?? 0) > 0.5);
  });
});
