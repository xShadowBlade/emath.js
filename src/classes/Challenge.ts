import { Type } from "class-transformer";
import "reflect-metadata";
import { DataManager, GameReset } from "../game";
import { Levelable, UpgradeData } from "./Upgrade";

import { Decimal } from "../E/e";

class ChallengeData extends UpgradeData {
    public static readonly placeholderChallengeData: ChallengeData = new (class implements ChallengeData {
        public get level(): Decimal {
            return new Decimal(Decimal.dZero);
        }

        public set level(level: Decimal) {
            console.warn(
                "eMath.js: Attempted to set level on placeholder challenge data. Possibly Challenge dataSupplier has not been set yet.",
            );
        }

        public get isActive(): boolean {
            return false;
        }

        public set isActive(isActive: boolean) {
            console.warn(
                "eMath.js: Attempted to set isActive on placeholder challenge data. Possibly Challenge dataSupplier has not been set yet.",
            );
        }

        public get levelBeforeActive(): Decimal {
            return new Decimal(Decimal.dZero);
        }

        public set levelBeforeActive(levelBeforeActive: Decimal) {
            console.warn(
                "eMath.js: Attempted to set levelBeforeActive on placeholder challenge data. Possibly Challenge dataSupplier has not been set yet.",
            );
        }
    })();

    /**
     * Whether the challenge is currently active.
     */
    public isActive: boolean = false;

    /**
     * The challenge level before the challenge was activated.
     */
    @Type(() => Decimal)
    public levelBeforeActive: Decimal = new Decimal(Decimal.dZero);
}

/**
 * A challenge that has levels and can be completed.
 * The requirements for the levels are "costs" that must be met to complete the challenge.
 */
class Challenge extends Levelable<ChallengeData> {
    protected override dataSupplier = () => ChallengeData.placeholderChallengeData;

    public override onAddToDataManager(dataManager: DataManager, prefix?: string): void {
        const dataKey = `${prefix ? prefix + "_" : ""}${this.id}`;

        this.dataSupplier = dataManager.setData(dataKey, new ChallengeData());

        // Populate the cache if it hasn't been populated yet
        this.withCacheSize(undefined, true);
    }

    /**
     * Reset layer that is called when the challenge is started (and completed if {@link resetOnComplete} is `true`).
     * If `null`, no reset will occur.
     */
    public reset: GameReset | null = null;

    /**
     * Whether to call the reset when the challenge is completed.
     * {@link reset} must not be `null` for this to have any effect.
     */
    public resetOnComplete: boolean = false;

    public enterChallenge(): void {
        if (this.data.isActive) {
            console.warn(`eMath.js: Attempted to enter challenge ${this.id} while it is already active.`);
            return;
        }

        this.data.isActive = true;
        this.data.levelBeforeActive = this.data.level;
        this.reset?.reset();
    }

    public exitChallenge(): void {
        if (!this.data.isActive) {
            console.warn(`eMath.js: Attempted to exit challenge ${this.id} while it is not active.`);
            return;
        }

        this.data.isActive = false;

        // Update level
        this.buyMax();
    }

    // Chainable setters

    /* oxlint-disable jsdoc/require-param, jsdoc/require-returns */
    /** @see {@link Challenge.reset} */
    public setReset(reset: GameReset | null): this {
        this.reset = reset;
        return this;
    }

    /** @see {@link Challenge.resetOnComplete} */
    public setResetOnComplete(resetOnComplete: boolean): this {
        this.resetOnComplete = resetOnComplete;
        return this;
    }
    /* oxlint-enable jsdoc/require-param, jsdoc/require-returns */
}

export { Challenge, ChallengeData };
