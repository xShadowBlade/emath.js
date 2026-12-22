/**
 * @file
 */
import { Decimal, EXP_LIMIT, FIRST_NEG_LAYER, LAYER_DOWN } from "./e";

/**
 * Utilities for determining the ordinality (rank) of {@link Decimal}s
 * - "Rank" of a number is its order in the sorted list of all possible numbers.
 *   - Represented by `bigint` because floats cant represent all int64 values.
 *   - Starts at 0. For float64, rank 0 = 0.0, rank 1 = 5e-324, rank 2 = 1e-323, etc. For {@link Decimal}, rank 0 = 0.0, rank 1 = {@link Decimal.dLayerMin}, etc.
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

    protected static readonly tempDataBufferFloat64 = new Float64Array(DecimalOrdinality.tempDataBuffer);
    protected static readonly tempDataBufferInt64 = new BigUint64Array(DecimalOrdinality.tempDataBuffer);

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
    public static readonly DECIMAL_LAYER_SPACE_CARDINALITY = DecimalOrdinality.decimalLayerToRank(Decimal.dLayerMax);

    /**
     * Number of possible values (cardinality) of {@link Decimal} when {@link Decimal.layer} === 0 and {@link Decimal.sign} === 1.
     * - Equal to the number of possible float64 values (number of possible {@link Decimal.mag} values) between {@link FIRST_NEG_LAYER} and {@link EXP_LIMIT}.
     */
    public static readonly DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0 = DecimalOrdinality.decimalMagToRank(
        Decimal.fromComponents_noNormalize(1, 0, EXP_LIMIT),
    );

    /**
     * Number of possible values (cardinality) of {@link Decimal} when {@link Decimal.layer} >= 1 and {@link Decimal.sign} === 1.
     * - Equal to the number of possible float64 values (number of possible {@link Decimal.mag} values) between {@link LAYER_DOWN} and {@link EXP_LIMIT}.
     */
    public static readonly DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 = DecimalOrdinality.decimalMagToRank(
        Decimal.fromComponents_noNormalize(1, 1, EXP_LIMIT),
    );

    /**
     * The number of possible values (cardinality) of {@link Decimal} with negative {@link Decimal.mag}.
     * - This is used to offset the rank of negative {@link Decimal}s so that they are less than positive {@link Decimal}s.
     */
    protected static readonly NEGATIVE_MAG_SPACE_CARDINALITY =
        DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY *
        DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;

    protected static readonly canUseMagSpaceCardinalityBitShortcut =
        DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 === 2n ** 58n;

    protected static readonly magSpaceCardinalityBitShortcutShift =
        DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 - 1n;

    /**
     * Converts a float64 to its int64 representation (IEEE 754 binary64).
     * @param float64 - The float64 value to convert.
     */
    public static float64ToInt64(float64: number): bigint {
        DecimalOrdinality.tempDataView.setFloat64(0, float64, DecimalOrdinality.ENDIANNESS);
        return DecimalOrdinality.tempDataView.getBigInt64(0, DecimalOrdinality.ENDIANNESS);

        // DecimalOrdinality.tempDataBufferFloat64[0] = float64;
        // return DecimalOrdinality.tempDataBufferInt64[0];
    }

    /**
     * Converts an int64 representation (IEEE 754 binary64) back to a float64.
     * @param int64 - The int64 value to convert.
     */
    public static int64ToFloat64(int64: bigint): number {
        DecimalOrdinality.tempDataView.setBigInt64(0, int64, DecimalOrdinality.ENDIANNESS);
        return DecimalOrdinality.tempDataView.getFloat64(0, DecimalOrdinality.ENDIANNESS);

        // DecimalOrdinality.tempDataBufferInt64[0] = int64;
        // return DecimalOrdinality.tempDataBufferFloat64[0];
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

        return signBit === 0n ? magnitudeBits : -magnitudeBits;
    }

    /**
     * Converts a rank (ordinality) back to its float64 value.
     * @param rank - The rank to convert. Shouldn't be NaN or Infinity.
     * @returns The float64 value corresponding to the given rank.
     */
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

    protected static decimalMagToRank(decimal: Decimal): bigint {
        /**
         * - `true` when negative
         */
        const magSign = decimal.mag < 0;
        let baseMagRank = DecimalOrdinality.float64ToRank(Math.abs(decimal.mag));

        const minMagRankAtThisLayer =
            decimal.layer === 0 ? DecimalOrdinality.FIRST_NEG_LAYER_RANK : DecimalOrdinality.LAYER_DOWN_RANK;

        if (magSign) {
            // For negative mag, reverse the ordering
            return DecimalOrdinality.EXP_LIMIT_RANK - minMagRankAtThisLayer - (baseMagRank - minMagRankAtThisLayer);
        }

        return baseMagRank - minMagRankAtThisLayer;
    }

    protected static rankToDecimalMag(layer: number, magRank: bigint): number {
        if (magRank < 0n) {
            // For negative mag, reverse the ordering
            return -DecimalOrdinality.rankToFloat64(DecimalOrdinality.EXP_LIMIT_RANK + magRank);
        }
        const minMagRankAtThisLayer =
            layer === 0 ? DecimalOrdinality.FIRST_NEG_LAYER_RANK : DecimalOrdinality.LAYER_DOWN_RANK;

        return DecimalOrdinality.rankToFloat64(magRank + minMagRankAtThisLayer);
    }

    /**
     * Returns the rank of the layer of a {@link Decimal}.
     * - When {@link Decimal.layer} can be accurately represented by an integer, its rank is equal to it.
     * - When {@link Decimal.layer} is above the max safe integer, every next layer is a possible layer, so its rank is equal to the number of layers above the max safe integer.
     * @param decimal - The {@link Decimal} whose layer rank is to be determined.
     * @returns The rank of the layer of the given {@link Decimal}.
     */
    protected static decimalLayerToRank(decimal: Decimal): bigint {
        // When decimal.layer can be accurately represented by integer, its rank is equal to it
        if (decimal.layer <= Number.MAX_SAFE_INTEGER) {
            return BigInt(decimal.layer);
        }

        // When above max safe integer, every next layer is a possible layer
        return (
            DecimalOrdinality.float64ToRank(decimal.layer) -
            DecimalOrdinality.MAX_SAFE_INTEGER_RANK +
            DecimalOrdinality.MAX_SAFE_INTEGER_AS_BIGINT
        );
    }

    protected static rankToDecimalLayer(layerRank: bigint): number {
        // When layerRank can be accurately represented by integer, its layer is equal to it
        if (layerRank <= Number.MAX_SAFE_INTEGER) {
            return Number(layerRank);
        }

        // When above max safe integer, every next layer is a possible layer
        return DecimalOrdinality.rankToFloat64(
            layerRank - DecimalOrdinality.MAX_SAFE_INTEGER_AS_BIGINT + DecimalOrdinality.MAX_SAFE_INTEGER_RANK,
        );
    }

    protected static globalRankToLayerRank(globalRank: bigint): bigint {
        if (DecimalOrdinality.canUseMagSpaceCardinalityBitShortcut) {
            return globalRank >> 58n;
        }

        return globalRank / DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
    }

    protected static globalRankToMagRank(globalRank: bigint): bigint {
        if (DecimalOrdinality.canUseMagSpaceCardinalityBitShortcut) {
            return globalRank & DecimalOrdinality.magSpaceCardinalityBitShortcutShift;
        }

        return globalRank % DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
    }

    protected static layerRankToGlobalRankOffset(layerRank: bigint): bigint {
        if (DecimalOrdinality.canUseMagSpaceCardinalityBitShortcut) {
            return layerRank << 58n;
        }

        return layerRank * DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
    }

    /**
     * Converts a {@link Decimal} to a rank.
     * - Rank 0 = 0.0, rank 1 = {@link Decimal.dLayerMin}, etc
     * @param decimal - The {@link Decimal} to convert.
     * @returns The rank of the given {@link Decimal}.
     */
    public static decimalToRank(decimal: Decimal): bigint {
        // let baseRank =
        //     // Offset by negative mag space cardinality to make room for small numbers
        //     DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY +
        //     // Add ordinality of layers
        //     (decimal.layer !== 0
        //         ? // If its negative mag, subtract ordinality of layers instead since negative mag is reversed (more negative mag = decreasing rank)
        //           BigInt(Math.sign(decimal.mag)) *
        //           // Get number of layers (= rank since layer 0 doesn't count) * number of mags per layer = number of mags in all previous layers
        //           (DecimalOrdinality.decimalLayerToRank(decimal) *
        //               DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 +
        //               (decimal.layer > 0 && decimal.mag > 0
        //                   ? DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0
        //                   : 0n))
        //         : // If its layer 0, no need to add ordinality of layers (no previous layers to count)
        //           0n) +
        //     // Add ordinality of mag within layer
        //     DecimalOrdinality.decimalMagToRank(decimal);

        let baseRank = DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY + DecimalOrdinality.decimalMagToRank(decimal);

        // Case -1: Negative mag (layer > 0 also)
        if (decimal.layer > 0 && decimal.mag < 0) {
            // baseRank -= DecimalOrdinality.decimalLayerToRank(decimal) * DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
            baseRank -= DecimalOrdinality.layerRankToGlobalRankOffset(DecimalOrdinality.decimalLayerToRank(decimal));
        }

        // Case 0: Layer 0
        if (decimal.layer === 0) {
            // no need to add ordinality of layers (no previous layers to count)
        }

        // Case 1: Layer > 0 and mag > 0
        if (decimal.layer > 0 && decimal.mag > 0) {
            // baseRank +=
            //     DecimalOrdinality.decimalLayerToRank(decimal) * DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 +
            //     DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0;
            baseRank +=
                DecimalOrdinality.layerRankToGlobalRankOffset(DecimalOrdinality.decimalLayerToRank(decimal)) +
                DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0;
        }

        // Sign
        if (decimal.sign === -1) {
            baseRank = -baseRank;
        }

        return baseRank;
    }

    /**
     * Converts a rank to a {@link Decimal}.
     * @param rank - The rank to convert.
     * @returns The {@link Decimal} corresponding to the given rank.
     */
    public static rankToDecimal(rank: bigint): Decimal {
        if (rank === 0n) {
            return new Decimal(Decimal.dZero);
        }

        const sign = rank < 0n ? -1 : 1;
        const absRank = sign === -1 ? -rank : rank;

        if (absRank < DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY) {
            // Negative mag
            // const layerRank = absRank / DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
            const layerRank = DecimalOrdinality.globalRankToLayerRank(absRank);
            // const magRank = absRank % DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
            const magRank = DecimalOrdinality.globalRankToMagRank(absRank);
            const layer = DecimalOrdinality.rankToDecimalLayer(
                DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY - layerRank,
            );
            const mag = DecimalOrdinality.rankToDecimalMag(1, -magRank);
            return Decimal.fromComponents_noNormalize(sign, layer, mag);
        }

        // if (layerRank === DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY) {
        if (
            absRank <
            DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY + DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0
        ) {
            // Layer 0
            const magRank = absRank - DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY;
            const mag = DecimalOrdinality.rankToDecimalMag(0, magRank);
            return Decimal.fromComponents_noNormalize(sign, 0, mag);
        }

        // Positive mag
        // const layerRankOnlyIncludePositiveLayers =
        // (absRank -
        // DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY -
        // DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0) /
        // DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
        const layerRankOnlyIncludePositiveLayers = DecimalOrdinality.globalRankToLayerRank(
            absRank -
                DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY -
                DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0,
        );

        // const magRank =
        //     (absRank - DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0) %
        //     DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0;
        const magRank = DecimalOrdinality.globalRankToMagRank(
            absRank -
                DecimalOrdinality.NEGATIVE_MAG_SPACE_CARDINALITY -
                DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0,
        );
        const mag = DecimalOrdinality.rankToDecimalMag(1, magRank);

        const layer = DecimalOrdinality.rankToDecimalLayer(layerRankOnlyIncludePositiveLayers);

        return Decimal.fromComponents_noNormalize(sign, layer, mag);
    }

    /**
     * Returns the average (mean) of two {@link Decimal}s in rank space.
     * The advantage of this over other averages like arithmetic mean ((a+b)/2) and geometric mean (sqrt(a*b)) is that it works well for very large, very small numbers, and very different numbers.
     * However it is around half as fast as those methods (from primitive benchmarks).
     * @param a - The first {@link Decimal}.
     * @param b - The second {@link Decimal}.
     * @returns The average of the two {@link Decimal}s in rank space.
     */
    public static rankSpaceAverage(a: Decimal, b: Decimal): Decimal {
        return DecimalOrdinality.rankToDecimal(
            // Right bit shift to divide by 2 faster
            (DecimalOrdinality.decimalToRank(a) + DecimalOrdinality.decimalToRank(b)) >> 1n,
        );
    }
}

// Test
// console.log(DecimalOrdinality.float64ToRank(0)); // 0n
// console.log(DecimalOrdinality.float64ToRank(Number.MIN_VALUE)); // 1n
// console.log(DecimalOrdinality.float64ToRank(1));
// console.log(DecimalOrdinality.float64ToRank(-1));

// console.log(DecimalOrdinality.decimalToRank(new Decimal(1)));
// console.log(DecimalOrdinality.decimalMagToRank(Decimal.dLayerMin)); // 1n
// console.log(DecimalOrdinality.rankToDecimalLayer(1n));
// console.log(DecimalOrdinality.canUseMagSpaceCardinalityBitShortcut);
// console.log(DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0);
// console.log(DecimalOrdinality.rankToDecimalLayer(DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY)); // 1.79(...)e308

// console.log(DecimalOrdinality.rankToDecimal(1n));
// console.log(Decimal.dLayerMin);
// console.log(DecimalOrdinality.rankToDecimal(1n));
// console.log(
//     DecimalOrdinality.rankToDecimal(DecimalOrdinality.decimalToRank(Decimal.fromComponents_noNormalize(1, 100, -99))),
// );

// console.log(
//     DecimalOrdinality.rankToDecimal(DecimalOrdinality.decimalToRank(Decimal.fromComponents_noNormalize(1, 0, 99.5))),
// );

// console.log(
//     DecimalOrdinality.rankToDecimal(DecimalOrdinality.decimalToRank(Decimal.fromComponents_noNormalize(1, 102, 99.5))),
// );

// console.log(DecimalOrdinality.rankSpaceAverage(new Decimal(1), new Decimal("1ee99")));

// console.log(DecimalOrdinality.decimalToRank(new Decimal(2)) - DecimalOrdinality.decimalToRank(new Decimal(1)));

// console.log(DecimalOrdinality.LAYER_DOWN_RANK);
// console.log(DecimalOrdinality.EXP_LIMIT_RANK);
// console.log(DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY);

// Cardinality of Decimals
// const cardinalityDecimal =
//     // 2 possible signs
//     2n *
//         (DecimalOrdinality.DECIMAL_LAYER_SPACE_CARDINALITY *
//             DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 +
//             DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_0) +
//     // 0
//     1n;

// console.log(cardinalityDecimal);
// console.log(DecimalOrdinality.DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0);

// console.log(new Decimal(Number(cardinalityDecimal)));

// Test: find values of EXP_LIMIT such that DECIMAL_MAG_SPACE_CARDINALITY_LAYER_ABOVE_0 is a power of 2
// const targetCardinality: bigint = 2n << 57n;

// let lowerBound = 1;
// let upperBound = 1e21;

// function testCardinality(testExpLimit: number): bigint {
//     return DecimalOrdinality.float64ToRank(testExpLimit) - DecimalOrdinality.float64ToRank(Math.log10(testExpLimit));
// }

// let currentTest = (lowerBound + upperBound) / 2;

// let i = 0;

// while (currentTest < upperBound && currentTest > lowerBound && i < 10000) {
//     const cardinality = testCardinality(currentTest);

//     if (cardinality < targetCardinality) {
//         lowerBound = currentTest;
//     } else if (cardinality > targetCardinality) {
//         upperBound = currentTest;
//     }
//     currentTest = (lowerBound + upperBound) / 2;
//     i++;
// }

// console.log(`Tested EXP_LIMIT: ${currentTest}`);
// console.log(`Number of iterations: ${i}`);
// console.log(`Cardinality: ${testCardinality(currentTest)}`);
// console.log(`Target Cardinality: ${targetCardinality}`);

// Benchmark
// const benchTestA = new Decimal(3);
// const benchTestB = new Decimal("1e1000");
// const iterations = 5_000_000;

// // Warm up
// for (let i = 0; i < 10000; i++) {
//     DecimalOrdinality.rankSpaceAverage(benchTestA, benchTestB);
// }

// performance.mark("rankSpaceAverage-start");
// for (let i = 0; i < iterations; i++) {
//     DecimalOrdinality.rankSpaceAverage(benchTestA, benchTestB);
// }
// performance.mark("rankSpaceAverage-end");
// let measureRankSpace = performance.measure(
//     `rankSpaceAverage(${benchTestA.toString()}, ${benchTestB.toString()})`,
//     "rankSpaceAverage-start",
//     "rankSpaceAverage-end",
// );

// console.log(`${measureRankSpace.name}: ${measureRankSpace.duration}ms`);

// for (let i = 0; i < 10000; i++) {
//     mean(benchTestA, benchTestB);
// }

// performance.mark("mean-start");
// for (let i = 0; i < iterations; i++) {
//     mean(benchTestA, benchTestB);
// }
// performance.mark("mean-end");
// let measureMean = performance.measure(
//     `mean(${benchTestA.toString()}, ${benchTestB.toString()})`,
//     "mean-start",
//     "mean-end",
// );

// console.log(`${measureMean.name}: ${measureMean.duration}ms`);

export { DecimalOrdinality };
