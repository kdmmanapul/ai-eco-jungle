import type { FloraId, SpeciesId } from "./catalog";

// Every tuning number of the simulation in one plain object (documentation/canon.md section 4, "Tuned numbers").
// The engine copies it into the world at creation, so a snapshot carries the numbers it was run with, and the
// harness can try a change with `--config` without editing code. Change canon and this file together.
//
// Units: "points" are the 0 to 100 scale shown to spectators; "hundredths" are the stored scale (0 to 10,000).
// Food energy is counted in hundredths of a hunger point, so eating 4,000 of it takes 40 points off hunger.

/** The nine animals. The two insect colonies are tuned separately. */
export type AnimalId = Exclude<SpeciesId, "ant-colony" | "bee-swarm">;
export type ColonyKindId = Extract<SpeciesId, "ant-colony" | "bee-swarm">;

export interface SpeciesTuning {
  /** Walking and sprinting speed, in hundredths of a tile per real second. */
  walk: number;
  sprint: number;
  /** How far it notices things, in tenths of a tile. */
  see: number;
  /** Seconds of sprinting from fresh to spent. */
  staminaSeconds: number;
  /** Hunger and thirst gained per in-game hour, in hundredths. */
  hungerPerHour: number;
  thirstPerHour: number;
  /** Hunger (points) at which it starts looking for food. `nightHungerOnset` applies at night. */
  hungerOnset: number;
  nightHungerOnset: number;
  /** Thirst (points) at which it heads for water. */
  thirstOnset: number;
  /** Food energy in an adult body, in hundredths. Its carcass holds this much. */
  mass: number;
  /** Average lifespan in in-game days; individuals vary by `life.lifespanSpreadPercent`. */
  lifespanDays: number;
  litterMin: number;
  litterMax: number;
  /** In-game hours a well-fed mother carries her young. A hungry one takes longer. */
  gestationHours: number;
  /** In-game hours for `mateUrge` to fill in a healthy, fed adult with room around it. */
  urgeHours: number;
  /** Tiles a female will travel to reach a mate. */
  mateRange: number;
  /** Breeding stops while more than `crowdLimit` of its kind (itself included) are within `crowdRadius` tiles. */
  crowdRadius: number;
  crowdLimit: number;
  /** Breeding also stops above this percent of the starting count: what the jungle can carry of the species. */
  capPercent: number;
  /** Trait baselines, 0 to 100. Speed and perception start at 50 for every species. */
  strength: number;
  stealth: number;
  aggression: number;
  /** Chance per thousand that it throws off an attacker and hurts it. */
  repelPermille: number;
  /** Waits for prey that is asleep, busy or very close instead of running it down. */
  ambush: boolean;
  /** Adults square up to rivals of their own kind. */
  fights: boolean;
}

export interface FloraTuning {
  /** Portions a plant carries when full. 0 means it is never food. */
  maxFood: number;
  /** Food energy per portion, in hundredths. */
  foodEnergy: number;
  /** In-game hours for one portion to grow back on average soil in clear weather. */
  regrowHours: number;
  /** True when the whole crop comes back at once (fig trees fruit in cycles). */
  cycle: boolean;
}

export interface ColonyTuning {
  startPopulation: number;
  capPopulation: number;
  /** Insects added per colony update when food is plentiful, before the cap slows it. */
  growth: number;
  /** Share of the cap that eaters cannot reach (the nest itself), in percent. */
  corePercent: number;
  /** A full colony founds a new one with this chance per thousand per update. */
  foundPermille: number;
}

export interface Tuning {
  species: Record<AnimalId, SpeciesTuning>;
  flora: Record<FloraId, FloraTuning>;
  colony: Record<ColonyKindId, ColonyTuning>;
  needs: {
    /** Hunger and thirst rise at this percent of the normal rate while asleep. */
    sleepRatePercent: number;
    /** The young burn this percent of an adult's hunger and thirst. */
    youngRatePercent: number;
    /** Health lost per hour at full hunger or thirst, as a percent of the hourly hunger or thirst rate. */
    starveDamagePercent: number;
    /** Health regained per in-game hour when fed and watered, in hundredths. Doubled while asleep. */
    regenPerHour: number;
    regenMaxHunger: number;
    regenMaxThirst: number;
    /** Energy regained per tick while walking, standing and sleeping. */
    energyWalk: number;
    energyIdle: number;
    energySleep: number;
    /** A sprinter gives up at this energy and rests until `restedEnergy`. */
    spentEnergy: number;
    restedEnergy: number;
    /** Energy needed to start a hunt. */
    huntEnergy: number;
    /** Fear lost per decision (twice a second). */
    fearDecay: number;
    poisonHours: number;
    /** Total health a crimson cap takes, in hundredths. */
    poisonDamage: number;
    glowcapHeal: number;
  };
  ai: {
    wanderScore: number;
    flockScore: number;
    followScore: number;
    sleepOnsetScore: number;
    sleepHoldScore: number;
    mateScore: number;
    /** Thirst counts for this percent of an equal hunger: it kills sooner. */
    thirstWeightPercent: number;
    /** A need scores this at its onset and `needMaxScore` at 100. */
    needBaseScore: number;
    needMaxScore: number;
    restScore: number;
    healScore: number;
    dropScore: number;
    fleeScore: number;
    /** Added to the action already under way, so a creature does not flip between two near-equal choices. */
    commitBonus: number;
    /** Day animals fall asleep at night below these, and wake above the `wake` values. Points. */
    sleepMaxHunger: number;
    /** Night animals doze through the day only while well fed: below this hunger. */
    daySleepMaxHunger: number;
    sleepMaxThirst: number;
    wakeHunger: number;
    wakeThirst: number;
    /** A hunter of its kind this close is fled from even when it is not hunting. Tenths of a tile. */
    closeThreat: number;
    asleepCloseThreat: number;
    /** An ambusher that is not moving is noticed at only this percent of that distance. */
    stillAmbusherPercent: number;
    /** The crocodile takes anything drinking or swimming whose strength is at most this. */
    bankPreyStrength: number;
    /** A sleeper's sight, as a percent of normal. */
    asleepSeePercent: number;
    /** A day animal's sight at night, as a percent of normal. */
    nightSeePercent: number;
    /** Herd alarm, flocking and following distances, in tenths of a tile. */
    alarmRadius: number;
    flockRadius: number;
    flockFar: number;
    flockNear: number;
    followFar: number;
    /** Tiles searched for a plant, normally and when very hungry (above `hungryPoints`). */
    plantReach: number;
    plantReachHungry: number;
    hungryPoints: number;
    glowcapReach: number;
    glowcapReachBloom: number;
    /** Health (points) below which a creature looks for a glowcap. */
    healBelow: number;
    /** Chance per thousand, per hungry decision, that a crimson cap tempts a creature of average perception. */
    crimsonTemptPermille: number;
    crimsonTemptBloomPermille: number;
    /** A hunter looks for prey within this percent of its sight, widening with hunger up to `starvingReachPercent` of that when starving. */
    huntReachPercent: number;
    starvingReachPercent: number;
    /** An ambusher stays put until its hunger passes this many points; only then does it go looking for prey. */
    ambusherSearchPoints: number;
    /** An ambusher strikes at busy prey within this range, and at anything within `pounceRange`. Tenths of a tile. */
    ambushRange: number;
    pounceRange: number;
    /** A hunter runs down awake prey only when its sprint is at least this percent of the prey's. */
    chaseEdgePercent: number;
    fleeTicksMin: number;
    fleeTicksMax: number;
    /** Chance per thousand per decision that two rivals standing close start a fight. */
    rivalFightPermille: number;
    rivalRadius: number;
    wanderSpeedPercent: number;
    wanderPauseTicks: number;
    wanderWalkMinTicks: number;
    wanderWalkMaxTicks: number;
    /** Largest change of direction per decision while wandering, in heading steps. */
    wanderTurn: number;
  };
  hunt: {
    /** How close a hunter must get to strike, in fixed-point units (256 per tile). */
    strikeRange: number;
    killPermille: number;
    woundPermille: number;
    /** Each point of strength the hunter has over its prey adds this many per thousand to the kill chance. */
    strengthPermille: number;
    /** Added when the prey is asleep or busy. */
    surprisePermille: number;
    youngHunterPermille: number;
    woundDamage: number;
    repelDamage: number;
    fightDamage: number;
    fightTicks: number;
    strikeTicks: number;
    restAfterMissTicks: number;
    restAfterRepelTicks: number;
    fleeAfterWoundTicks: number;
    fleeAfterMissTicks: number;
    /** A chase is dropped when the prey is further than this percent of the hunter's sight. */
    giveUpPercent: number;
    /** The most a hunter eats in one bite of meat, in hundredths. */
    meatBite: number;
    biteTicks: number;
    eatTicks: number;
    drinkTicks: number;
    insectTicks: number;
    hideTicksMin: number;
    hideTicksMax: number;
    /** In-game hours a carcass lasts. */
    carcassHours: number;
  };
  life: {
    /** A newborn's body holds this percent of an adult's food energy; it grows the rest by eating. */
    birthMassPercent: number;
    /** The least hunger a newborn starts with, in hundredths. The mother pays for what is in its belly. */
    newbornHunger: number;
    /** A newborn's belly holds this many in-game hours of its own needs, if that is less than `newbornHunger` allows: a slow-living python is born hungrier than a capybara. */
    newbornBellyHours: number;
    /** A mother stops feeding her unborn young above this hunger, and a young animal stops growing. */
    growMaxHunger: number;
    /** Starting animals vary from the species baseline by up to this much per trait; young by `mutation` from their parents. */
    traitSpread: number;
    mutation: number;
    youngSpeedPercent: number;
    youngStrengthPercent: number;
    /** Decline starts at this percent of the lifespan. */
    oldAgePercent: number;
    oldSpeedPercent: number;
    oldStrengthPercent: number;
    lifespanSpreadPercent: number;
    mateHealthMin: number;
    mateHungerMax: number;
    /** A male needs this much `mateUrge` to be chosen. */
    maleUrgeMin: number;
    mateTicks: number;
  };
  soil: {
    grassMax: number;
    /** Food energy in one graze. */
    grassEnergy: number;
    /** Chance per thousand, per in-game hour, that a grazed tile grows a portion back. */
    grassRegrowPermille: number;
    /** Fertility a plant draws for each portion it grows, and loses when it is eaten bare. */
    fertilityDraw: number;
    fertilityBareCost: number;
    /** Fertility a tile under a rotting carcass gains, and its neighbors half of it. */
    carcassFertility: number;
    /** Fertility an ant colony adds to the tiles around it per colony update. */
    antFertility: number;
    antRadius: number;
    /** Natural fertility never rises above this; fertilizer sets 255 and it sinks back in about a day. */
    fertilityCap: number;
    /** Growth speed in percent of normal, by weather. */
    rainGrowPercent: number;
    droughtGrowPercent: number;
    /** Regrow times vary by this percent either way. */
    regrowJitterPercent: number;
    /** Chance per thousand that a toucan's fruit meal reseeds a bare plant nearby. */
    seedPermille: number;
    seedRadius: number;
  };
  colonies: {
    updateTicks: number;
    /** Food energy of one insect, in hundredths. */
    insectEnergy: number;
    /** Most insects one creature takes in a meal. */
    biteInsects: number;
    /** A hungry insect eater notices a colony this far away and can feed this close to it. Tiles. */
    senseRadius: number;
    feedRadius: number;
    stingDamage: number;
    /** Tiles an ant colony reaches for a carcass, and the meat energy it carries off per update. */
    carcassRadius: number;
    carcassBite: number;
    /** Insects lost per thousand per update to upkeep. */
    upkeepPermille: number;
    /** No new colonies above this percent of the starting count. */
    capPercent: number;
    /** A bee swarm speeds up the regrowth of plants this many tiles around it. */
    pollinateRadius: number;
    pollinateTicks: number;
  };
  weather: {
    /** Chance per thousand, per region per in-game hour, that clear weather turns. */
    changePermille: number;
    /** Of those changes, this many per thousand are fog; the rest are rain. */
    fogPermille: number;
    minHours: number;
    maxHours: number;
    /** Thirst rate in percent of normal. Rain's is negative: nobody is thirsty in the rain. */
    rainThirstPercent: number;
    droughtThirstPercent: number;
    heatThirstPercent: number;
    /** Sight in percent of normal. */
    rainSeePercent: number;
    fogSeePercent: number;
    stormSeePercent: number;
    /** Sprinting costs this percent more energy by day in a heatwave. */
    heatEnergyPercent: number;
    /** Ticks between lightning strikes in a stormy region. */
    boltMinTicks: number;
    boltMaxTicks: number;
    boltScareRadius: number;
    boltScareTicks: number;
    boltDamage: number;
    /** Fliers move at this percent of their speed in a storm. */
    stormFlyPercent: number;
  };
  events: {
    rainBurstHours: number;
    fogBankHours: number;
    fruitBloomHours: number;
    sporeBloomHours: number;
    heatwaveHours: number;
    droughtHours: number;
    stormHours: number;
    /** Unborn young grow this percent faster in a region in fruit bloom. */
    bloomGestationPercent: number;
    /** A migration brings this many herds of the prey species furthest below its starting count. */
    migrationHerds: number;
    surgeLevel: number;
    surgeRiseTicks: number;
    surgeHoldTicks: number;
    surgeRecedeTicks: number;
  };
  drops: {
    noticeRadius: number;
    /** Fixed-point units. */
    claimRange: number;
    lifetimeHours: number;
    canteenHours: number;
    firstAidHeal: number;
    firstAidBelow: number;
    canteenAbove: number;
    foodAbove: number;
    camoHours: number;
    camoStealthPercent: number;
    fruitEnergy: number;
    meatEnergy: number;
    fertilizerRadius: number;
    rainTotemHours: number;
    smokeRadius: number;
    smokeTicks: number;
    smokeCancelRadius: number;
    hornetRadius: number;
    hornetHours: number;
    /** Health lost per tick inside a hornet swarm. */
    hornetDamage: number;
    zoneFleeTicks: number;
  };
  flood: {
    /** The Flood rises for this percent of its length, holds for `holdPercent`, and recedes in what is left. */
    risePercent: number;
    holdPercent: number;
    /** At its height this percent of the land is still dry. */
    dryPercent: number;
    drownGraceTicks: number;
    drownDamage: number;
    wadeSpeedPercent: number;
    /** Land animals move off when the water is this many flood levels from their tile. */
    fleeMargin: number;
  };
  newcomers: {
    /** The safety net: a species below this percent of its starting count gets a small group at the map edge. */
    floorPercent: number;
    /** At most this many animals per arrival. */
    groupMax: number;
    everyHours: number;
  };
  worldgen: {
    /** Shares of the map, per thousand. */
    lakePermille: number;
    pondPermille: number;
    rockPermille: number;
    swampPermille: number;
    grassPermille: number;
    /** Shares of the map at or above elevation 1, 2 and 3, per thousand. */
    level1Permille: number;
    level2Permille: number;
    level3Permille: number;
    /** Tiles either side of the main river that belong to Fang River. */
    riverRegionWidth: number;
  };
}

type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

/** Any subset of the tuning, as the harness `--config` file gives it. */
export type TuningOverrides = DeepPartial<Tuning>;

export const TUNING: Tuning = {
  species: {
    jaguar: {
      walk: 150,
      sprint: 440,
      see: 70,
      staminaSeconds: 7,
      hungerPerHour: 110,
      thirstPerHour: 450,
      hungerOnset: 50,
      nightHungerOnset: 30,
      thirstOnset: 62,
      mass: 16000,
      lifespanDays: 20,
      litterMin: 1,
      litterMax: 2,
      gestationHours: 40,
      urgeHours: 20,
      mateRange: 70,
      crowdRadius: 28,
      crowdLimit: 4,
      capPercent: 125,
      strength: 80,
      stealth: 70,
      aggression: 75,
      repelPermille: 0,
      ambush: false,
      fights: true,
    },
    python: {
      walk: 50,
      sprint: 250,
      see: 70,
      staminaSeconds: 5,
      hungerPerHour: 30,
      thirstPerHour: 250,
      hungerOnset: 50,
      nightHungerOnset: 50,
      thirstOnset: 62,
      mass: 6000,
      lifespanDays: 28,
      litterMin: 1,
      litterMax: 2,
      gestationHours: 36,
      urgeHours: 16,
      mateRange: 50,
      crowdRadius: 18,
      crowdLimit: 4,
      capPercent: 125,
      strength: 55,
      stealth: 75,
      aggression: 50,
      repelPermille: 0,
      ambush: true,
      fights: false,
    },
    crocodile: {
      walk: 60,
      sprint: 340,
      see: 40,
      staminaSeconds: 3,
      hungerPerHour: 30,
      thirstPerHour: 200,
      hungerOnset: 50,
      nightHungerOnset: 50,
      thirstOnset: 62,
      mass: 14000,
      lifespanDays: 32,
      litterMin: 1,
      litterMax: 2,
      gestationHours: 36,
      urgeHours: 16,
      mateRange: 60,
      crowdRadius: 14,
      crowdLimit: 5,
      capPercent: 125,
      strength: 85,
      stealth: 65,
      aggression: 80,
      repelPermille: 0,
      ambush: true,
      fights: true,
    },
    "harpy-eagle": {
      walk: 260,
      sprint: 600,
      see: 80,
      staminaSeconds: 6,
      hungerPerHour: 170,
      thirstPerHour: 450,
      hungerOnset: 50,
      nightHungerOnset: 50,
      thirstOnset: 70,
      mass: 6000,
      lifespanDays: 20,
      litterMin: 1,
      litterMax: 2,
      gestationHours: 40,
      urgeHours: 20,
      mateRange: 80,
      crowdRadius: 30,
      crowdLimit: 4,
      capPercent: 125,
      strength: 60,
      stealth: 50,
      aggression: 65,
      repelPermille: 0,
      ambush: false,
      fights: false,
    },
    capybara: {
      walk: 100,
      sprint: 330,
      see: 60,
      staminaSeconds: 12,
      hungerPerHour: 850,
      thirstPerHour: 750,
      hungerOnset: 48,
      nightHungerOnset: 48,
      thirstOnset: 62,
      mass: 12000,
      lifespanDays: 14,
      litterMin: 2,
      litterMax: 4,
      gestationHours: 30,
      urgeHours: 12,
      mateRange: 30,
      crowdRadius: 14,
      crowdLimit: 16,
      capPercent: 125,
      strength: 35,
      stealth: 45,
      aggression: 20,
      repelPermille: 0,
      ambush: false,
      fights: false,
    },
    tapir: {
      walk: 90,
      sprint: 310,
      see: 50,
      staminaSeconds: 12,
      hungerPerHour: 850,
      thirstPerHour: 750,
      hungerOnset: 48,
      nightHungerOnset: 48,
      thirstOnset: 62,
      mass: 20000,
      lifespanDays: 22,
      litterMin: 1,
      litterMax: 1,
      gestationHours: 40,
      urgeHours: 20,
      mateRange: 50,
      crowdRadius: 16,
      crowdLimit: 8,
      capPercent: 125,
      strength: 75,
      stealth: 40,
      aggression: 55,
      repelPermille: 200,
      ambush: false,
      fights: false,
    },
    monkey: {
      walk: 140,
      sprint: 370,
      see: 70,
      staminaSeconds: 12,
      hungerPerHour: 850,
      thirstPerHour: 750,
      hungerOnset: 48,
      nightHungerOnset: 48,
      thirstOnset: 62,
      mass: 8000,
      lifespanDays: 16,
      litterMin: 1,
      litterMax: 2,
      gestationHours: 30,
      urgeHours: 14,
      mateRange: 30,
      crowdRadius: 12,
      crowdLimit: 12,
      capPercent: 125,
      strength: 35,
      stealth: 50,
      aggression: 35,
      repelPermille: 0,
      ambush: false,
      fights: false,
    },
    toucan: {
      walk: 200,
      sprint: 460,
      see: 70,
      staminaSeconds: 12,
      hungerPerHour: 700,
      thirstPerHour: 700,
      hungerOnset: 48,
      nightHungerOnset: 48,
      thirstOnset: 70,
      mass: 4000,
      lifespanDays: 12,
      litterMin: 2,
      litterMax: 3,
      gestationHours: 24,
      urgeHours: 12,
      mateRange: 30,
      crowdRadius: 12,
      crowdLimit: 9,
      capPercent: 125,
      strength: 20,
      stealth: 45,
      aggression: 20,
      repelPermille: 0,
      ambush: false,
      fights: false,
    },
    frog: {
      walk: 60,
      sprint: 240,
      see: 30,
      staminaSeconds: 10,
      hungerPerHour: 500,
      thirstPerHour: 400,
      hungerOnset: 48,
      nightHungerOnset: 48,
      thirstOnset: 62,
      mass: 4000,
      lifespanDays: 10,
      litterMin: 3,
      litterMax: 5,
      gestationHours: 20,
      urgeHours: 10,
      mateRange: 20,
      crowdRadius: 8,
      crowdLimit: 12,
      capPercent: 125,
      strength: 10,
      stealth: 55,
      aggression: 10,
      repelPermille: 0,
      ambush: false,
      fights: false,
    },
  },
  flora: {
    "kapok-tree": { maxFood: 0, foodEnergy: 0, regrowHours: 0, cycle: false },
    "fig-tree": { maxFood: 3, foodEnergy: 7000, regrowHours: 30, cycle: true },
    bamboo: { maxFood: 2, foodEnergy: 7000, regrowHours: 8, cycle: false },
    "berry-bush": { maxFood: 2, foodEnergy: 7000, regrowHours: 14, cycle: false },
    glowcap: { maxFood: 1, foodEnergy: 1000, regrowHours: 24, cycle: false },
    "crimson-cap": { maxFood: 1, foodEnergy: 3000, regrowHours: 24, cycle: false },
  },
  colony: {
    "ant-colony": { startPopulation: 3000, capPopulation: 5000, growth: 60, corePercent: 15, foundPermille: 4 },
    "bee-swarm": { startPopulation: 2400, capPopulation: 4000, growth: 50, corePercent: 15, foundPermille: 4 },
  },
  needs: {
    sleepRatePercent: 40,
    youngRatePercent: 60,
    starveDamagePercent: 286,
    regenPerHour: 1500,
    regenMaxHunger: 7000,
    regenMaxThirst: 7000,
    energyWalk: 10,
    energyIdle: 50,
    energySleep: 80,
    spentEnergy: 2000,
    restedEnergy: 8000,
    huntEnergy: 7000,
    fearDecay: 500,
    poisonHours: 2.5,
    poisonDamage: 6250,
    glowcapHeal: 5000,
  },
  ai: {
    wanderScore: 100,
    flockScore: 120,
    followScore: 130,
    sleepOnsetScore: 140,
    sleepHoldScore: 700,
    mateScore: 350,
    thirstWeightPercent: 125,
    needBaseScore: 150,
    needMaxScore: 1000,
    restScore: 600,
    healScore: 650,
    dropScore: 700,
    fleeScore: 1500,
    commitBonus: 100,
    sleepMaxHunger: 60,
    daySleepMaxHunger: 25,
    sleepMaxThirst: 55,
    wakeHunger: 85,
    wakeThirst: 70,
    closeThreat: 26,
    asleepCloseThreat: 8,
    stillAmbusherPercent: 40,
    bankPreyStrength: 40,
    asleepSeePercent: 35,
    nightSeePercent: 70,
    alarmRadius: 45,
    flockRadius: 70,
    flockFar: 22,
    flockNear: 7,
    followFar: 11,
    plantReach: 4,
    plantReachHungry: 9,
    hungryPoints: 80,
    glowcapReach: 4,
    glowcapReachBloom: 7,
    healBelow: 60,
    crimsonTemptPermille: 12,
    crimsonTemptBloomPermille: 60,
    huntReachPercent: 140,
    starvingReachPercent: 200,
    ambusherSearchPoints: 60,
    ambushRange: 45,
    pounceRange: 15,
    chaseEdgePercent: 112,
    fleeTicksMin: 25,
    fleeTicksMax: 45,
    rivalFightPermille: 1,
    rivalRadius: 22,
    wanderSpeedPercent: 55,
    wanderPauseTicks: 40,
    wanderWalkMinTicks: 20,
    wanderWalkMaxTicks: 70,
    wanderTurn: 40,
  },
  hunt: {
    strikeRange: 115,
    killPermille: 620,
    woundPermille: 230,
    strengthPermille: 3,
    surprisePermille: 150,
    youngHunterPermille: 200,
    woundDamage: 4000,
    repelDamage: 3000,
    fightDamage: 2800,
    fightTicks: 35,
    strikeTicks: 5,
    restAfterMissTicks: 50,
    restAfterRepelTicks: 60,
    fleeAfterWoundTicks: 50,
    fleeAfterMissTicks: 40,
    giveUpPercent: 220,
    meatBite: 4000,
    biteTicks: 30,
    eatTicks: 30,
    drinkTicks: 25,
    insectTicks: 15,
    hideTicksMin: 80,
    hideTicksMax: 130,
    carcassHours: 5,
  },
  life: {
    birthMassPercent: 35,
    newbornHunger: 6000,
    newbornBellyHours: 20,
    growMaxHunger: 7000,
    traitSpread: 8,
    mutation: 3,
    youngSpeedPercent: 80,
    youngStrengthPercent: 60,
    oldAgePercent: 85,
    oldSpeedPercent: 85,
    oldStrengthPercent: 80,
    lifespanSpreadPercent: 20,
    mateHealthMin: 6000,
    mateHungerMax: 6000,
    maleUrgeMin: 3000,
    mateTicks: 30,
  },
  soil: {
    grassMax: 2,
    grassEnergy: 3500,
    grassRegrowPermille: 60,
    fertilityDraw: 2,
    fertilityBareCost: 8,
    carcassFertility: 30,
    antFertility: 1,
    antRadius: 2,
    fertilityCap: 200,
    rainGrowPercent: 250,
    droughtGrowPercent: 50,
    regrowJitterPercent: 25,
    seedPermille: 50,
    seedRadius: 6,
  },
  colonies: {
    updateTicks: 100,
    insectEnergy: 20,
    biteInsects: 200,
    senseRadius: 30,
    feedRadius: 30,
    stingDamage: 800,
    carcassRadius: 6,
    carcassBite: 400,
    upkeepPermille: 4,
    capPercent: 150,
    pollinateRadius: 2,
    pollinateTicks: 300,
  },
  weather: {
    changePermille: 45,
    fogPermille: 350,
    minHours: 2,
    maxHours: 6,
    rainThirstPercent: -160,
    droughtThirstPercent: 170,
    heatThirstPercent: 135,
    rainSeePercent: 85,
    fogSeePercent: 50,
    stormSeePercent: 70,
    heatEnergyPercent: 50,
    boltMinTicks: 20,
    boltMaxTicks: 60,
    boltScareRadius: 5,
    boltScareTicks: 40,
    boltDamage: 2500,
    stormFlyPercent: 50,
  },
  events: {
    rainBurstHours: 4,
    fogBankHours: 5,
    fruitBloomHours: 6,
    sporeBloomHours: 6,
    heatwaveHours: 6,
    droughtHours: 24,
    stormHours: 5,
    bloomGestationPercent: 100,
    migrationHerds: 3,
    surgeLevel: 3,
    surgeRiseTicks: 200,
    surgeHoldTicks: 1800,
    surgeRecedeTicks: 120,
  },
  drops: {
    noticeRadius: 9,
    claimRange: 154,
    lifetimeHours: 6,
    canteenHours: 3,
    firstAidHeal: 6000,
    firstAidBelow: 8000,
    canteenAbove: 3500,
    foodAbove: 2500,
    camoHours: 24,
    camoStealthPercent: 150,
    fruitEnergy: 7000,
    meatEnergy: 7000,
    fertilizerRadius: 2,
    rainTotemHours: 6,
    smokeRadius: 6,
    smokeTicks: 200,
    smokeCancelRadius: 9,
    hornetRadius: 4,
    hornetHours: 2,
    hornetDamage: 30,
    zoneFleeTicks: 30,
  },
  flood: {
    risePercent: 60,
    holdPercent: 30,
    dryPercent: 2,
    drownGraceTicks: 30,
    drownDamage: 300,
    wadeSpeedPercent: 50,
    fleeMargin: 3,
  },
  newcomers: {
    floorPercent: 15,
    groupMax: 6,
    everyHours: 24,
  },
  worldgen: {
    lakePermille: 35,
    pondPermille: 45,
    rockPermille: 100,
    swampPermille: 140,
    grassPermille: 270,
    level1Permille: 240,
    level2Permille: 120,
    level3Permille: 50,
    riverRegionWidth: 7,
  },
};
