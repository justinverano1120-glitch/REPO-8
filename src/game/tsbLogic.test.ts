import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TSB_ARENA_OBSTACLES,
  TSB_BLACK_FLASH_DAMAGE,
  TSB_CHARACTER_KITS,
  TSB_CRIT_M1_DAMAGE,
  TSB_DASH_CONFIG,
  TSB_DOWNSLAM,
  TSB_M1_STEPS,
  TSB_MAX_HP,
  TSB_MINI_UPPERCUT,
  TSB_WALL_COMBO,
  clampTsbCameraPitch,
  clampTsbCameraZoom,
  computeSideDashCounterPosition,
  computeTsbSideDashDistance,
  findNearestWallForCombo,
  getTsbSkillSpec,
  isWithinFrontalBlockCone,
  resolveEmpoweredM1Tier,
  resolveTsbBlockOutcome,
  resolveTsbDashDirection,
} from './tsbLogic.ts';
import type { FighterId } from '../shared/gameData.ts';

test('TSB M1 chain totals 14% across 4 hits and has correct hitstun & ragdoll timings', () => {
  assert.equal(TSB_MAX_HP, 100);
  assert.equal(TSB_M1_STEPS.length, 4);
  const total = TSB_M1_STEPS.reduce((sum, s) => sum + s.damage, 0);
  assert.equal(total, 14);
  assert.equal(TSB_M1_STEPS[0].hitstunSec, 0.38);
  assert.equal(TSB_M1_STEPS[1].hitstunSec, 0.38);
  assert.equal(TSB_M1_STEPS[2].hitstunSec, 0.48);
  assert.equal(TSB_M1_STEPS[2].cancelWindow, true);
  assert.equal(TSB_M1_STEPS[3].ragdollSec, 2.0);
  assert.equal(TSB_MINI_UPPERCUT.airHitstunSec, 0.85);
  assert.equal(TSB_DOWNSLAM.rollSec, 0.70);
  assert.equal(TSB_WALL_COMBO.bonusDamage, 12);
  assert.equal(TSB_WALL_COMBO.cooldownSec, 6.0);
  assert.equal(TSB_WALL_COMBO.triggerWindowSec, 0.25);
});

test('Side Dash distance scales down proportionally with HP%', () => {
  const fullHpDist = computeTsbSideDashDistance(100, 100);
  const halfHpDist = computeTsbSideDashDistance(50, 100);
  const lowHpDist = computeTsbSideDashDistance(10, 100);
  assert.ok(fullHpDist > halfHpDist);
  assert.ok(halfHpDist > lowHpDist);
  assert.equal(TSB_DASH_CONFIG.frontBackCooldownSec, 5.0);
  assert.equal(TSB_DASH_CONFIG.sideCooldownSec, 2.0);
  assert.equal(TSB_DASH_CONFIG.evasiveCooldownSec, 18.0);
});

test('Directional dash detection maps W/S/A/D cleanly', () => {
  assert.equal(resolveTsbDashDirection(0, -1), 'front');
  assert.equal(resolveTsbDashDirection(0, 0), 'front');
  assert.equal(resolveTsbDashDirection(0, 1), 'back');
  assert.equal(resolveTsbDashDirection(-1, 0), 'left');
  assert.equal(resolveTsbDashDirection(1, 0), 'right');
});

test('Frontal 120° Block, Guard-Break, Perfect Block (0.18s) -> Crit (10%) -> Black Flash (24%)', () => {
  // Defender facing +Z (rotY = 0)
  assert.equal(isWithinFrontalBlockCone(0, 0, 0, 0, 4), true);
  assert.equal(isWithinFrontalBlockCone(0, 0, 0, 1.5, 4), true);
  assert.equal(isWithinFrontalBlockCone(0, 0, 0, 0, -4), false);

  // Perfect block within 0.18s
  assert.equal(
    resolveTsbBlockOutcome({
      defenderBlocking: true,
      defenderX: 0,
      defenderZ: 0,
      defenderRotY: 0,
      attackerX: 0,
      attackerZ: 3,
      unblockable: false,
      isM1OrDash: true,
      blockStartedAtSec: 10.0,
      nowSec: 10.15,
    }),
    'perfect_block'
  );

  // Regular block past 0.18s
  assert.equal(
    resolveTsbBlockOutcome({
      defenderBlocking: true,
      defenderX: 0,
      defenderZ: 0,
      defenderRotY: 0,
      attackerX: 0,
      attackerZ: 3,
      unblockable: false,
      isM1OrDash: true,
      blockStartedAtSec: 10.0,
      nowSec: 10.30,
    }),
    'blocked'
  );

  // Behind 120° cone guard-breaks
  assert.equal(
    resolveTsbBlockOutcome({
      defenderBlocking: true,
      defenderX: 0,
      defenderZ: 0,
      defenderRotY: 0,
      attackerX: 0,
      attackerZ: -3,
      unblockable: false,
      isM1OrDash: true,
      blockStartedAtSec: 10.0,
      nowSec: 10.10,
    }),
    'guard_broken_backstab'
  );

  // Unblockable skill shatters frontal block
  assert.equal(
    resolveTsbBlockOutcome({
      defenderBlocking: true,
      defenderX: 0,
      defenderZ: 0,
      defenderRotY: 0,
      attackerX: 0,
      attackerZ: 3,
      unblockable: true,
      isM1OrDash: false,
      blockStartedAtSec: 10.0,
      nowSec: 10.10,
    }),
    'guard_broken_skill'
  );

  const critHit = resolveEmpoweredM1Tier({
    baseDamage: 3,
    critReady: true,
    blackFlashReady: false,
    isM1OrUppercutOrDownslam: true,
  });
  assert.equal(critHit.tier, 'crit');
  assert.equal(critHit.damage, TSB_CRIT_M1_DAMAGE);
  assert.equal(critHit.consumedCrit, true);

  const bfHit = resolveEmpoweredM1Tier({
    baseDamage: 4,
    critReady: false,
    blackFlashReady: true,
    isM1OrUppercutOrDownslam: true,
  });
  assert.equal(bfHit.tier, 'black_flash');
  assert.equal(bfHit.damage, TSB_BLACK_FLASH_DAMAGE);
  assert.equal(bfHit.consumedBlackFlash, true);
});

test('Strictly ONLY JM and Khen have counters on Skill 4; Prime, Marjohn, Damen have NO counters', () => {
  const roster: FighterId[] = ['prime', 'jm', 'khen', 'marjohn', 'damen'];
  for (const id of roster) {
    const kit = TSB_CHARACTER_KITS[id];
    assert.equal(kit.length, 4, `${id} must have 4 base skills`);
    for (let s = 1; s <= 4; s++) {
      const skill = getTsbSkillSpec(id, s as 1 | 2 | 3 | 4);
      assert.equal(skill.slot, s);
      if ((id === 'jm' || id === 'khen') && s === 4) {
        assert.equal(skill.isCounter, true, `${id} slot 4 must be a counter`);
      } else {
        assert.equal(skill.isCounter, false, `${id} slot ${s} must NOT be a counter`);
      }
    }
  }
});

test('Camera pitch/zoom clamps, wall combo detection, and side-dash counter placement', () => {
  assert.equal(clampTsbCameraPitch(-1), 0.06);
  assert.equal(clampTsbCameraPitch(3), 1.32);
  assert.equal(clampTsbCameraZoom(1), 6.0);
  assert.equal(clampTsbCameraZoom(50), 24.0);

  const wallRes = findNearestWallForCombo(0, 0.2, -21.0, TSB_ARENA_OBSTACLES, 62.0);
  assert.equal(wallRes.hitWall, true);
  assert.ok(wallRes.obstacle);

  const counterPos = computeSideDashCounterPosition(5, 5, 0, 62.0);
  assert.ok(counterPos.z < 5);
});
