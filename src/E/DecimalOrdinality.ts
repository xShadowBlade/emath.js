/**
 * @file
 */
import { Decimal, EXP_LIMIT, FIRST_NEG_LAYER, LAYER_DOWN } from "./e";

/**
 * Utilities for determing ordinality (rank) of {@link Decimal}s
 * - "Rank" of a number is its order in the sorted list of all possible numbers.
 *   - Represented by `bigint` because floats cant represent all int64 values.
 *   - Starts at 0. For float64, rank 0 = 0.0, rank 1 = 5e-324, rank 2 = 1e-323, etc.
 *   - Negative rank is its equivalent positive rank but negative sign.
 *   - -0.0 and +0.0 have the same rank of 0.
 *   - Does not include infinites or NaNs.
 */
class DecimalOrdinality {
    /**
     * Used in {@link DataView} operations to determine endianness of the system.
     * - `false` = big-endian, `true` = little-endian.
     */
    public static readonly ENDIANNESS = false;

    /**
     * Temporarily store float64 and int64 values to convert between them.
     */
    protected static readonly tempDataBuffer = new ArrayBuffer(8);

    /**
     * Reads and writes to {@link tempDataBuffer} to convert between float64 and int64 values.
     */
    protected static readonly tempDataView = new DataView(DecimalOrdinality.tempDataBuffer);

    /**
     * - When {@link Decimal.layer} === 0, range of {@link Decimal.mag} is between {@link FIRST_NEG_LAYER} (will be scaled to rank 0) and {@link EXP_LIMIT_RANK}.
     * - When {@link Decimal.layer} >= 1, range of {@link Decimal.mag} is between {@link LAYER_DOWN_RANK} (will be scaled to rank 0) and {@link EXP_LIMIT_RANK}.
     */
    public static readonly FIRST_NEG_LAYER_RANK: bigint = DecimalOrdinality.float64ToRank(FIRST_NEG_LAYER);
    public static readonly LAYER_DOWN_RANK: bigint = DecimalOrdinality.float64ToRank(LAYER_DOWN);

    public static readonly EXP_LIMIT_RANK: bigint = DecimalOrdinality.float64ToRank(EXP_LIMIT);

    public static readonly MAX_SAFE_INTEGER_RANK: bigint = DecimalOrdinality.float64ToInt64(Number.MAX_SAFE_INTEGER);

    public static readonly MAX_SAFE_INTEGER_AS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

    /**
     * Number of possible values (cardinality) of {@link Decimal.layer}, excluding 0.
     */
    public static readonly DECIMAL_LAYER_SPACE_CARDINALITY = DecimalOrdinality.getDecimalLayerRank(Decimal.dLayerMax);

    public static readonly DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0 = DecimalOrdinality.getDecimalMagUnsignedRank(
        Decimal.fromComponents_noNormalize(1, 0, EXP_LIMIT),
    );

    public static readonly DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 = DecimalOrdinality.getDecimalMagUnsignedRank(
        Decimal.fromComponents_noNormalize(1, 1, EXP_LIMIT),
    );

    protected static readonly NEGATIVE_MAG_SPACE_CARDINALITY =
        DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY *
        DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;

    /**
     * Converts a float64 to its int64 representation (IEEE 754 binary64).
     * @param float64 - The float64 value to convert.
     */
    public static float64ToInt64(float64: number): bigint {
        DecimalOrdinality.tempDataView.setFloat64(0, float64, DecimalOrdinality.ENDIANNESS);
        return DecimalOrdinality.tempDataView.getBigInt64(0, DecimalOrdinality.ENDIANNESS);
    }

    /**
     * Converts an int64 representation (IEEE 754 binary64) back to a float64.
     * @param int64 - The int64 value to convert.
     */
    public static int64ToFloat64(int64: bigint): number {
        DecimalOrdinality.tempDataView.setBigInt64(0, int64, DecimalOrdinality.ENDIANNESS);
        return DecimalOrdinality.tempDataView.getFloat64(0, DecimalOrdinality.ENDIANNESS);
    }

    /**
     * Converts a float64 value to its rank (ordinality).
     * @param float64 - The float64 value to convert. Shouldn't be NaN or Infinity.
     * @returns The rank of the float64 value.
     */
    public static float64ToRank(float64: number): bigint {
        const int64 = DecimalOrdinality.float64ToInt64(float64);

        const signBit = int64 >> 63n;
        const magnitudeBits = int64 & 0x7fffffffffffffffn;

        // Special case for -0.0
        if (magnitudeBits === 0n && signBit === 1n) {
            return 0n;
        }

        // TODO: when its negative, does output have to -1n?
        return signBit === 0n ? magnitudeBits : -magnitudeBits;
    }

    public static rankToFloat64(rank: bigint): number {
        /**
         * - `true` when negative
         */
        const sign = rank < 0n;

        if (!sign) {
            // Positive
            return DecimalOrdinality.int64ToFloat64(rank);
        } else {
            // Negative
            return -DecimalOrdinality.int64ToFloat64(rank);
        }
    }

    protected static getDecimalMagUnsignedRank(decimal: Decimal): bigint {
        /**
         * - `true` when negative
         */
        const magSign = decimal.mag < 0;
        let baseMagRank = DecimalOrdinality.float64ToRank(Math.abs(decimal.mag));

        const maxMagRankAtThisLayer =
            decimal.layer === 0 ? DecimalOrdinality.FIRST_NEG_LAYER_RANK : DecimalOrdinality.LAYER_DOWN_RANK;

        if (magSign) {
            const minMagRankAtThisLayer =
                decimal.layer === 0 ? DecimalOrdinality.FIRST_NEG_LAYER_RANK : DecimalOrdinality.LAYER_DOWN_RANK;
            // For negative mag, reverse the ordering
            return maxMagRankAtThisLayer - minMagRankAtThisLayer - (baseMagRank - maxMagRankAtThisLayer);
        }

        return baseMagRank - maxMagRankAtThisLayer;
    }

    // Excludes 0
    protected static getDecimalLayerRank(decimal: Decimal): bigint {
        // When decimal.layer can be accurately represented by integer, its rank is equal to it
        if (decimal.layer <= Number.MAX_SAFE_INTEGER) {
            return BigInt(decimal.layer);
        }

        // When above max safe, every next layer is a possible layer
        return (
            DecimalOrdinality.float64ToRank(decimal.layer) -
            DecimalOrdinality.MAX_SAFE_INTEGER_RANK +
            DecimalOrdinality.MAX_SAFE_INTEGER_AS_BIGINT
        );
    }

    public static decimalToRank(decimal: Decimal): bigint {
        let baseRank =
            DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY +
            (decimal.layer !== 0
                ? BigInt(Math.sign(decimal.mag)) *
                  (DecimalOrdinality.getDecimalLayerRank(decimal) *
                      DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0)
                : 0n) +
            DecimalOrdinality.getDecimalMagUnsignedRank(decimal);

        if (decimal.sign === -1) {
            baseRank = -baseRank;
        }

        return baseRank;
    }

    // public static rankToDecimal(rank: bigint): Decimal {}

    public static rankSpaceAverage(a: Decimal, b: Decimal): Decimal {
        return DecimalOrdinality.rankToDecimal(
            (DecimalOrdinality.decimalToRank(a) + DecimalOrdinality.decimalToRank(b)) >> 1n,
        );
    }
}

// Test
console.log(DecimalOrdinality.float64ToRank(0));
console.log(DecimalOrdinality.float64ToRank(Number.MIN_VALUE));
// console.log(DecimalOrdinality.float64ToRank(1));
// console.log(DecimalOrdinality.float64ToRank(-1));

// console.log(DecimalOrdinality.decimalToRank(new Decimal(1)));
console.log(DecimalOrdinality.getDecimalMagUnsignedRank(Decimal.dLayerMin));
console.log(DecimalOrdinality.decimalToRank(Decimal.dLayerMin));

console.log(DecimalOrdinality.decimalToRank(new Decimal(2)) - DecimalOrdinality.decimalToRank(new Decimal(1)));

// console.log(DecimalOrdinality.LAYER_DOWN_RANK);
// console.log(DecimalOrdinality.EXP_LIMIT_RANK);
// console.log(DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY);

// Cardinality of Decimals
const cardinalityDecimal =
    // 2 possible signs
    2n *
        ((DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY - 1n) *
            DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 +
            DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0) +
    // 0
    1n;

// console.log(cardinalityDecimal);

console.log(new Decimal(Number(cardinalityDecimal)));

export { DecimalOrdinality };
