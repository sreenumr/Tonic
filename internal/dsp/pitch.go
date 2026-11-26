package dsp

import "math"

// Pitch detection for the tuner: the YIN algorithm (de Cheveigné & Kawahara,
// 2002) with parabolic interpolation around the chosen lag, which resolves
// the period to a small fraction of a sample - well under 1 cent across the
// range of guitar, bass, ukulele, violin and voice.

// PitchMinHz and PitchMaxHz bound the search: a 5-string bass's low B is
// ~31 Hz; a guitar's highest fretted notes are ~1.3 kHz.
const (
	PitchMinHz = 30.0
	PitchMaxHz = 1500.0
)

// yinThreshold: the first dip of the normalized difference function below
// this is taken as the period. Lower is stricter (fewer octave errors,
// more "no pitch" frames on noisy input).
const yinThreshold = 0.15

// DetectPitch estimates the fundamental frequency of samples. Clarity is
// 1 - the normalized difference at the chosen lag (1 = perfectly periodic);
// a frequency of 0 means no clear pitch (silence, noise, or a chord).
//
// The window must hold at least two periods of the lowest pitch wanted:
// 4096 samples at 44.1 kHz reaches down to ~22 Hz.
func DetectPitch(samples []float64, sampleRate int) (freq, clarity float64) {
	sr := float64(sampleRate)
	n := len(samples)
	minLag := int(sr / PitchMaxHz)
	maxLag := int(sr / PitchMinHz)
	if maxLag > n/2 {
		maxLag = n / 2
	}
	if minLag < 2 || maxLag <= minLag+2 {
		return 0, 0
	}

	// Ignore near-silence: below ~-60 dBFS RMS there is nothing to tune.
	var energy float64
	for _, s := range samples {
		energy += s * s
	}
	if math.Sqrt(energy/float64(n)) < 0.001 {
		return 0, 0
	}

	// The difference function and its cumulative mean normalization are
	// computed lazily, lag by lag, stopping one past the bottom of the
	// first dip: high notes cost a fraction of a full search.
	w := n - maxLag // integration window
	cmnd := make([]float64, maxLag+2)
	cmnd[0] = 1
	var running float64
	next := 1 // first lag not yet computed
	at := func(tau int) float64 {
		for ; next <= tau; next++ {
			var sum float64
			for i := 0; i < w; i++ {
				diff := samples[i] - samples[i+next]
				sum += diff * diff
			}
			running += sum
			if running == 0 {
				cmnd[next] = 1
			} else {
				cmnd[next] = sum * float64(next) / running
			}
		}
		return cmnd[tau]
	}

	tau := -1
	for t := minLag; t < maxLag; t++ {
		if at(t) < yinThreshold {
			// Walk down to the bottom of this dip.
			for t+1 < maxLag && at(t+1) < cmnd[t] {
				t++
			}
			tau = t
			break
		}
	}
	if tau < 0 {
		return 0, 0
	}
	at(tau + 1)

	// Parabolic interpolation for a sub-sample period.
	better := float64(tau)
	if tau > 1 && tau < maxLag {
		a, b, c := cmnd[tau-1], cmnd[tau], cmnd[tau+1]
		den := a + c - 2*b
		if den != 0 {
			better += (a - c) / (2 * den)
		}
	}
	return sr / better, math.Max(0, 1-cmnd[tau])
}
