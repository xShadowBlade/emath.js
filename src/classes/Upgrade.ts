/**
 * @file Declares classes related to upgrades.
 */
import "reflect-metadata";

import { Type } from "class-transformer";

import type { DecimalSource } from "../E/e";
import { Decimal } from "../E/e";
import { DataManager, StaticClassWithData, SubscribableDataEntry } from "../game";
import { Currency } from "./Currency";
import { InvalidDecimalProtections } from "./InvalidDecimalProtections";
import type { calculateInverseFunction } from "./numericalAnalysis/inverseFunction";
import type { MeanMode } from "./numericalAnalysis/numericalAnalysis";
import type { calculateSum } from "./numericalAnalysis/sum";
import { UpgradeCost } from "./UpgradeCost";

/**
 * Data that has a level.
 */
interface LevelData {
    level: Decimal;
}

/**
 * Stores the data for an upgrade.
 */
class UpgradeData implements LevelData {
    /**
     * A placeholder readonly upgrade data object that returns a level of 0.
     */
    public static readonly placeholderUpgradeData: UpgradeData = new (class implements UpgradeData {
        public get level(): Decimal {
            return new Decimal(Decimal.dZero);
        }

        public set level(level: Decimal) {
            console.warn(
                "eMath.js: Attempted to set level on placeholder upgrade data. Possibly Upgrade dataSupplier has not been set yet.",
            );
        }
    })();

    /**
     * The current level of the upgrade.
     */
    @Type(() => Decimal)
    public level: Decimal = new Decimal(Decimal.dZero);
}

/**
 * The result returned by {@link Upgrade.calculate}.
 */
// TODO: maybe cache and reuse instead of creating new result each time
class UpgradeCalculationResult {
    /**
     * The new level of the upgrade after the calculation.
     */
    public readonly newLevel: Decimal;

    /**
     * Entries of the cost for each currency used to buy the upgrade.
     * Is not included if the upgrade is an el upgrade (el = true).
     */
    public readonly costs: [currency: Currency, cost: Decimal][];
    // public costs: Map<Currency, Decimal> = new Map();

    constructor(newLevel: Decimal = new Decimal(Decimal.dZero), costs: typeof this.costs = []) {
        this.newLevel = newLevel;
        this.costs = costs;
    }

    /**
     * Deducts the costs from the associated currencies.
     */
    public deductCosts(): void {
        for (const [currency, cost] of this.costs) {
            currency.value = currency.value.sub(cost);
        }
    }

    /**
     * @returns The cost for the given currency. If the currency is not found, it returns 0.
     * @param currency - The currency to get the cost for.
     */
    public getCostForCurrency(currency: Currency): Decimal {
        const costEntry = this.costs.find(([costCurrency]) => costCurrency === currency);
        return costEntry ? costEntry[1] : Decimal.dZero;
    }
}

/**
 * Something that has levels and can be leveled up.
 * Levels are stored in game data manager.
 */
abstract class Levelable<TDataType extends LevelData> implements StaticClassWithData {
    /**
     * The ID of the upgrade.
     * Used to retrieve the upgrade when its data is stored in the data manager.
     */
    public readonly id: string;

    /**
     * The name of the upgrade. Defaults to the ID.
     * For display purposes only. Not used internally.
     */
    public name = "";

    /**
     * The level to set this upgrade when it is reset in {@link Currency.reset}.
     */
    public defaultLevel: Decimal = Decimal.dZero;

    /**
     * The maximum level of the upgrade.
     * If not set, the upgrade will have a maximum level of `Infinity` and can continue to increase indefinitely.
     */
    public maxLevel: Decimal = Decimal.dInf;

    /**
     * @returns A description of the upgrade based on this upgrade.
     * Not used internally, but you can use it to display a description.
     * @param upgradeContext - The upgrade object that the description is being run on.
     * @example
     * const description = (upgrade) => `This upgrade is at level ${upgrade.level}`;
     *
     * const upgrade = new Upgrade(...);
     *
     * // Buy a level of the upgrade
     * upgrade.buyOne();
     *
     * // Getter property
     * console.log(upgrade.description); // "This upgrade is at level 1"
     */
    public descriptionSupplier: (upgradeContext: this) => string = () => "";

    /**
     * @returns A description of the upgrade.
     * @see {@link descriptionSupplier}
     */
    public get description(): string {
        return this.descriptionSupplier(this);
    }

    /**
     * The protections for {@link level}.
     * @see {@link InvalidDecimalProtections}.
     */
    public readonly levelProtections = new InvalidDecimalProtections({
        allowNaN: false,
        allowInfinite: false,
        allowNegative: false,
    });

    /**
     * @returns A reference to the data of the upgrade.
     * Before this upgrade is added to the data manager ({@link onAddToDataManager}) (can occur when the upgrade is initialized/{@link effectOnAdd} is called),
     * this will return the {@link UpgradeData.placeholderUpgradeData} object.
     */
    protected abstract dataSupplier: () => TDataType;

    /**
     * @returns A reference to the data of the upgrade.
     * @see {@link dataSupplier}
     */
    protected get data(): TDataType {
        return this.dataSupplier();
    }

    /**
     * The current level of the upgrade.
     * @returns The current level of the upgrade.
     */
    get level(): Decimal {
        return this.data.level;
    }
    set level(level: DecimalSource) {
        this.data.level = this.levelProtections.validateValueOrElse(
            level,
            this.data.level,
            `Upgrade "${this.id}" level`,
            this,
        );

        this.levelDataEntry.notifyListeners();
    }

    /**
     * A {@link SubscribableDataEntry} for the {@link level} of this upgrade.
     * @see {@link SubscribableDataEntry}
     */
    public readonly levelDataEntry = SubscribableDataEntry.fromGetterSetter(
        () => this.level,
        (newLevel) => {
            this.level = newLevel;
        },
        false,
    );

    public readonly costs: UpgradeCost[] = [];
    protected lowerCacheSize: number | null = Upgrade.defaultCacheSize;

    /**
     * Creates a new upgrade object with the given id.
     * @param id - The {@link id} of the upgrade.
     */
    constructor(id: string) {
        this.id = id;
        this.name = id;
    }

    /**
     * Calculates the cost and how many upgrades you can buy.
     * If the {@link endLevel} is within the {@link lowerCache} bounds, it will use the {@link lowerCache} to calculate the cost and amount significantly faster.
     * Otherwise, it will use {@link calculateInverseFunction} and {@link calculateSum} (if applicable) to calculate the cost and amount.
     *
     * If this upgrade is a {@link SkillNode}, if this skill node has not been {@link SkillNode.isUnlocked} yet, an upgrade cannot be bought.
     *
     * The priority is:
     * 1. `target === 1`: buy one, manual check next cost
     * 2. {@link costBulk} exists: use it
     * 3. `lowerCache.isWithinBounds()`: look up in cache
     * 4. `el === true`: use {@link calculateInverseFunction}
     * 5. Otherwise: use {@link calculateInverseFunction} and {@link calculateSum}.
     *
     * - For {@link endLevel}s within the {@link lowerCache} bounds, this function has a max time complexity of O(log(n)) where n is the size of the {@link lowerCache}.
     * - For sum upgrades, this function has a max time complexity of O(n^2) where n is the number of iterations ({@link maxUpperIterations}).
     * - For el upgrades, this function has a max time complexity of O(n) where n is the number of iterations ({@link maxUpperIterations}).
     * @param value - The current value of the currency. Defaults to the current value of the currency.
     * @param startLevel - The starting level of the upgrade. Defaults the current level of the upgrade.
     * @param endLevel - The ending level or quantity to reach for the upgrade. If not provided, it will buy the maximum amount of upgrades possible (using target = `Infinity`).
     * @param meanMode - The mode/mean method to use. See {@link MeanMode}
     * @param maxUpperIterations - The amount of iterations to perform. Defaults to `15`.
     * @returns a {@link UpgradeCalculationResult} or [amount, cost] - Returns the amount of upgrades you can buy and the cost of the upgrades. If you can't afford any, it returns `[currentLevel, 0]`.
     * @see {@link UpgradeCalculationResult}
     */
    public calculate(
        startLevel: DecimalSource = this.level,
        endLevel: DecimalSource = Decimal.dInf,
        currencyValues?: Decimal[],
    ): UpgradeCalculationResult {
        // Check if upgrade has a cost
        if (this.costs.length === 0) {
            console.warn(`eMath.js: Upgrade "${this.id}" has no costs defined. Cannot calculate.`);

            return new UpgradeCalculationResult(this.level);
        }

        // Normalize the values
        startLevel = Decimal.fromValue_noAlloc(startLevel);
        endLevel = Decimal.fromValue_noAlloc(endLevel).min(this.maxLevel);

        // Bounds check
        if (startLevel.gte(endLevel)) {
            return new UpgradeCalculationResult(this.level);
        }

        // For every cost, calculate the amount of upgrades that can be bought
        let maxAffordableLevel = endLevel;
        for (let i = 0; i < this.costs.length; i++) {
            const cost = this.costs[i];
            const amount = cost.getMaximumAffordable(startLevel, endLevel, currencyValues?.[i]);

            if (amount.lt(maxAffordableLevel)) {
                maxAffordableLevel = amount;
            }
        }

        const result = new UpgradeCalculationResult(maxAffordableLevel);

        // If the max affordable level is less than or equal to the start level, return early
        if (maxAffordableLevel.lte(startLevel)) {
            return result;
        }

        for (const cost of this.costs) {
            if (cost.isEl()) {
                continue;
            }

            result.costs.push([
                cost.currency,
                cost.getAccumulatedCostAtLevel(maxAffordableLevel).sub(cost.lastAdjustmentValue),
            ]);
        }

        return result;
    }

    /**
     * @param level - The level to get the description for.
     * @returns A description of the upgrade at the given level.
     */
    public getDescriptionWithAlternateLevel(level: DecimalSource): string {
        return this.getFieldWithAlternateLevel(level, () => this.description);
    }

    /**
     * @returns The cost to buy the next upgrade. Equal to the {@link cost} evaluated at the current {@link level}.
     */
    public getNextCost(): UpgradeCalculationResult {
        return new UpgradeCalculationResult(
            this.level.add(Decimal.dOne),
            this.costs.map((cost) => [cost.currency, cost.cost(this.level)]),
        );
    }

    /**
     * Calculates the cost and how many upgrades you can buy with an end level that is the current level plus the {@link additiveLevelTarget}.
     * @param additiveLevelTarget - The additive level target to add to the current level.
     * @returns a {@link UpgradeCalculationResult}.
     * @see {@link calculate}
     */
    public calculateWithAdditiveLevelTarget(additiveLevelTarget: DecimalSource): UpgradeCalculationResult {
        return this.calculate(undefined, this.level.add(additiveLevelTarget));
    }

    /**
     * Calculates the cost of the next upgrade after the maximum affordable quantity.
     * @param calculationResult - The result of {@link calculate}. If not provided, it will calculate it using the current currency value and level.
     * @returns The cost of the next upgrade. Equal to the cost of the upgrade at the level of `amountAffordable` plus the cost of the next upgrade
     */
    public getCumulativeSubsequentCost(
        calculationResult: UpgradeCalculationResult = this.calculate(),
    ): UpgradeCalculationResult {
        return new UpgradeCalculationResult(
            calculationResult.newLevel.add(Decimal.dOne),
            this.costs.map((cost) => [
                cost.currency,
                cost.cost(calculationResult.newLevel).add(calculationResult.getCostForCurrency(cost.currency)),
            ]),
        );
    }

    /**
     * Buys an upgrade based on its ID or array position if enough currency is available.
     * @param calculationResult - The result of {@link Upgrade.calculate}. If not provided, it will calculate it using the current currency value and level.
     * @returns Returns true if the purchase or upgrade is successful, or false if a level cannot be bought or the new level is less than the current level.
     */
    protected buyMax(calculationResult: UpgradeCalculationResult = this.calculate()): boolean {
        // Check if affordable
        if (calculationResult.newLevel.lte(this.level)) {
            return false;
        }

        calculationResult.deductCosts();

        this.level = calculationResult.newLevel;

        return true;
    }

    /**
     * Called when the upgrade is added to the data manager.
     * Sets the {@link dataSupplier} and {@link currencySupplier} functions to return the correct data and currency.
     * @param dataManager - The data manager that the upgrade is being added to.
     * @param prefix - An optional prefix to add to the data key. If not provided, the data key will be the same as the upgrade id. If provided, the data key will be `${prefix}_${id}`.
     */
    public abstract onAddToDataManager(dataManager: DataManager, prefix?: string): void;

    /**
     * Gets the value of a field with an alternate level.
     * @param levelOverride - The level to temporarily override the current level with.
     * @param supplier - A function that returns the value of the field to get.
     * @returns The value of the field with the alternate level.
     */
    public getFieldWithAlternateLevel<T>(levelOverride: DecimalSource, supplier: () => T): T {
        // Store and change the level to the alternate level
        const originalLevel = this.level;
        this.data.level = new Decimal(levelOverride);

        const result = supplier();

        // Set back original using .data directly to bypass protections (probably the original level is already valid)
        this.data.level = originalLevel;

        return result;
    }

    /** @see {@link Upgrade.prototype.name} */
    public withName(name: typeof this.name): this {
        this.name = name;
        return this;
    }

    /** @see {@link Upgrade.descriptionSupplier} */
    public withDescriptionSupplier(descriptionSupplier: typeof this.descriptionSupplier): this {
        this.descriptionSupplier = descriptionSupplier;
        return this;
    }

    /**
     * Sets the size or disables the lower cache for the upgrade.
     * @param cacheSize - The size of the lower cache. If `null`, the lower cache will be disabled.
     * @returns this
     */
    public withCacheSize(cacheSize: number | null = this.lowerCacheSize, init = false): this {
        this.lowerCacheSize = cacheSize;

        for (const cost of this.costs) {
            if (init) cost.initCache();
            cost.fillCache(this.lowerCacheSize);
        }

        return this;
    }

    /**
     * Changes the {@link levelProtections} options for this upgrade.
     * Equivalent to calling {@link InvalidDecimalProtections.setProtections} on the {@link levelProtections} object.
     * @param newLevelProtections - The new level protections to set.
     * @returns this
     */
    public withLevelProtectionOptions(
        newLevelProtections: Parameters<InvalidDecimalProtections["setProtections"]>[0],
    ): this {
        this.levelProtections.setProtections(newLevelProtections);
        return this;
    }

    /** @see {@link Upgrade.maxLevel} */
    public withMaxLevel(maxLevel: typeof this.maxLevel): this {
        this.maxLevel = maxLevel;

        // If the lower cache exists, fill it with the new max level
        this.withCacheSize();
        return this;
    }

    /** @see {@link UpgradeCost} */
    public withCost(costCurrency: Currency, costFn: typeof UpgradeCost.prototype.cost): this {
        return this.withCustomCost(new UpgradeCost(costCurrency, costFn));
    }

    /** @see {@link UpgradeCost} */
    public withCustomCost(cost: UpgradeCost): this {
        cost.withUpgrade(this);
        this.costs.push(cost);
        return this;
    }

    /** @see {@link UpgradeCost.prototype.el} */
    public withEl(el: typeof UpgradeCost.prototype.el): this {
        for (const cost of this.costs) {
            cost.withEl(el);
        }

        return this;
    }

    /** @see {@link Upgrade.defaultLevel} */
    public withDefaultLevel(defaultLevel: typeof this.defaultLevel): this {
        this.defaultLevel = defaultLevel;

        this.withCacheSize();

        // If the current level is less than the new default level, set the level to the new default level
        if (this.level.lt(defaultLevel)) {
            this.level = defaultLevel;
        }

        return this;
    }
}

/**
 * An upgrade with levels that can be purchased with a currency.
 * It has effects that can be run when the upgrade is bought or when it is added to the data manager.
 * @template TEffectReturnType - The return type of the {@link effect} function. Defaults to `unknown`.
 */
class Upgrade<TEffectReturnType = unknown> extends Levelable<UpgradeData> {
    /**
     * The effect of the upgrade. This runs when the upgrade is bought, and instantly if `runEffectInstantly` is true.
     * @param level - The current level of the upgrade.
     * @param upgradeContext - The upgrade object that the effect is being run on.
     */
    public effect: (level: Decimal, upgradeContext: this) => TEffectReturnType = () => {
        // Empty effect placeholder
        return undefined as unknown as TEffectReturnType;
    };

    /**
     * The effect that runs only once when the upgrade is added to the data manager.
     * @param upgradeContext - The upgrade object that the effect is being run on.
     */
    public effectOnAdd: (upgradeContext: this) => TEffectReturnType = () => {
        // Empty effect placeholder
        return undefined as unknown as TEffectReturnType;
    };

    protected override dataSupplier = () => UpgradeData.placeholderUpgradeData;

    /**
     * The default size of the {@link lowerCache} when it is first created. Can be changed with {@link withCacheSize}.
     * @default 10000
     */
    public static readonly defaultCacheSize = 10000;

    public latestEffectOnAddResult: TEffectReturnType | undefined = undefined;
    public latestEffectResult: TEffectReturnType | undefined = undefined;

    protected getEffect(): TEffectReturnType {
        return this.effect(this.level, this);
    }

    /**
     * Calls the {@link effect} function with the arguments for this and the currency.
     */
    public runEffect(): void {
        this.latestEffectResult = this.getEffect();
    }

    protected getEffectOnAdd(): TEffectReturnType {
        return this.effectOnAdd(this);
    }

    /**
     * Calls the {@link runEffectOnAdd} function with the arguments for this and the currency.
     */
    public runEffectOnAdd(): void {
        this.latestEffectOnAddResult = this.getEffectOnAdd();
    }

    public override onAddToDataManager(dataManager: DataManager, prefix?: string): void {
        const dataKey = `${prefix ? prefix + "_" : ""}${this.id}`;

        this.dataSupplier = dataManager.setData(dataKey, new UpgradeData());

        // Populate the cache if it hasn't been populated yet
        this.withCacheSize(undefined, true);

        this.runEffectOnAdd();
    }

    /**
     * Called when the upgrade data is loaded from the data manager.
     */
    public onLoadData(): void {
        // Run setter method to run protections and other side effects of setting the level.
        this.level = this.data.level;

        this.runEffect();
    }

    public override buyMax(calculationResult?: UpgradeCalculationResult): boolean {
        const result = super.buyMax(calculationResult);

        if (result) {
            this.runEffect();
        }

        return result;
    }

    /**
     * Buys one upgrade if enough currency is available.
     * @returns Returns true if enough currency is available and the 1 upgrade is bought, or false if there is not enough currency.
     */
    public buyOne(): boolean {
        return this.buyMax(this.calculate(undefined, this.level.add(Decimal.dOne)));
    }

    // Chainable setters

    /* oxlint-disable jsdoc/require-param, jsdoc/require-returns */
    /** @see {@link Upgrade.effect} */
    public withEffect(effect: typeof this.effect): this {
        this.effect = effect;
        return this;
    }

    /** @see {@link Upgrade.effectOnAdd} */
    public withEffectOnAdd(effectOnAdd: typeof this.effectOnAdd): this {
        this.effectOnAdd = effectOnAdd;
        return this;
    }
    /* oxlint-enable jsdoc/require-param, jsdoc/require-returns */
}

/**
 * The requirements for a skill tree node. Can be a {@link SkillNode} or an object with a skill and a level that is required.
 */
interface SkillRequirement {
    /**
     * The skill node that is required.
     */
    skill: Upgrade<any> | SkillNode<any>;

    /**
     * The level that is required for the skill node.
     * If not specified, the skill node must be at least level 1.
     */
    level: DecimalSource;
}

/**
 * Represents an upgrade in the skill tree.
 * Each upgrade has its own id, name, description, cost, required skills, maximum level, and effect.
 */
class SkillNode<TEffectReturnType = unknown> extends Upgrade<TEffectReturnType> {
    /**
     * The skill nodes that are required to unlock this skill node.
     * See {@link SkillRequirement} for more information.
     * - Can also be a function that takes the skill tree context and returns the required skills.
     * - Can also be a function that takes the contexts and returns a boolean indicating if the skill is unlocked (`true` is unlocked, `false` is not unlocked).
     */
    public requirements?:
        | (SkillNode | SkillRequirement)[]
        | ((skillNodeContext: SkillNode<TEffectReturnType>) => (SkillNode | SkillRequirement)[])
        | ((skillNodeContext: SkillNode<TEffectReturnType>) => boolean);

    public withRequirements(requirements: typeof this.requirements): this {
        this.requirements = requirements;
        return this;
    }

    /**
     * @returns If this skill is unlocked.
     */
    public isUnlocked(): boolean {
        // If there are no required skills, the skill is unlocked
        if (!this.requirements || this.requirements.length === 0) {
            return true;
        }

        // If the required skills are a function, call it
        const requiredSkills = typeof this.requirements === "function" ? this.requirements(this) : this.requirements;

        // If the requirements is a boolean, return the boolean value
        if (typeof requiredSkills === "boolean") {
            return requiredSkills;
        }

        // Check if all the required skills are unlocked
        return requiredSkills.every((requiredSkill) => {
            // If the required skill is a skill node with extra levels, check if the level is high enough
            if ("skill" in requiredSkill) {
                if (requiredSkill.skill instanceof SkillNode) {
                    return requiredSkill.skill.level.gte(requiredSkill.level) && requiredSkill.skill.isUnlocked();
                }

                return requiredSkill.skill.level.gte(requiredSkill.level);
            }

            // If the required skill is just a skill node, check if it is unlocked
            return requiredSkill.isUnlocked();
        });
    }

    public override calculate(startLevel?: DecimalSource, endLevel?: DecimalSource): UpgradeCalculationResult {
        if (!this.isUnlocked()) {
            return new UpgradeCalculationResult(this.level);
        }

        return super.calculate(startLevel, endLevel);
    }
}

export { Levelable, SkillNode, Upgrade, UpgradeData };
export type { SkillRequirement, UpgradeCalculationResult };
