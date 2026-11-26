package dsp

import (
	"math"
	"math/rand"
	"testing"
)

func cents(got, want float64) float64 { return 1200 * math.Log2(got/want) }

// pluck makes a string-like tone: a fundamental plus decaying harmonics
// (the 2nd stronger than the fundamental, as on a low guitar string, which
// is what trips naive detectors into octave errors), plus a little noise.
func pluck(freq float64, sr, n int, noise float64) []float64 {
	rng := rand.New(rand.NewSource(1))
	amps := []float64{0.6, 1.0, 0.5, 0.35, 0.2, 0.12}
	out := make([]float64, n)
	for i := range out {
		t := float64(i) / float64(sr)
		var v float64
		for h, a := range amps {
			v += a * math.Sin(2*math.Pi*freq*float64(h+1)*t+float64(h))
		}
		out[i] = 0.2*v + noise*(rng.Float64()*2-1)
	}
	return out
}

func TestDetectPitch(t *testing.T) {
	cases := []struct {
		name string
		freq float64
	}{
		{"bass low B", 30.87},
		{"bass E1", 41.20},
		{"guitar low E", 82.41},
		{"guitar A", 110.00},
		{"guitar D", 146.83},
		{"guitar G", 196.00},
		{"guitar B", 246.94},
		{"guitar high E", 329.63},
		{"A4 +15 cents", 440 * math.Pow(2, 15.0/1200)},
		{"violin E5", 659.26},
		{"12th fret high E", 659.26 * 2},
	}
	for _, sr := range []int{44100, 48000} {
		for _, c := range cases {
			got, clarity := DetectPitch(pluck(c.freq, sr, 4096, 0.01), sr)
			if e := math.Abs(cents(got, c.freq)); e > 1 || clarity < 0.8 {
				t.Errorf("%s @%d: got %.2f Hz (%.2f cents off, clarity %.2f), want %.2f", c.name, sr, got, e, clarity, c.freq)
			}
		}
	}
}

func TestDetectPitchSilenceAndNoise(t *testing.T) {
	if f, _ := DetectPitch(make([]float64, 4096), 44100); f != 0 {
		t.Errorf("silence: got %.2f Hz, want 0", f)
	}
	rng := rand.New(rand.NewSource(2))
	noise := make([]float64, 4096)
	for i := range noise {
		noise[i] = 0.3 * (rng.Float64()*2 - 1)
	}
	if f, _ := DetectPitch(noise, 44100); f != 0 {
		t.Errorf("white noise: got %.2f Hz, want 0", f)
	}
}

func BenchmarkDetectPitch(b *testing.B) {
	s := pluck(82.41, 48000, 4096, 0.01)
	for i := 0; i < b.N; i++ {
		DetectPitch(s, 48000)
	}
}
