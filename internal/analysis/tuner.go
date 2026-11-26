package analysis

import (
	"math"
	"sync"

	"musichelper/internal/dsp"
)

// tunerWindow is the number of most recent samples each tuner reading
// looks at: ~85-93 ms, enough periods for a bass's low B (31 Hz) while
// still following a changing note quickly.
const tunerWindow = 4096

// TunerResult is one tuner reading. Freq is 0 when there's no clear single
// pitch (silence, noise, a strummed chord). Note naming and cents are left
// to the client, which knows the chosen reference pitch (A4 = 440 Hz etc.).
type TunerResult struct {
	Mode    string  `json:"mode"` // always "tuner", so clients can route it
	Freq    float64 `json:"freq"`
	Clarity float64 `json:"clarity"`
	Level   float64 `json:"level"` // RMS of the window, 0-1
}

// TunerAnalyzer keeps the latest tunerWindow samples of a live stream.
// Push and Analyze may be called from different goroutines.
type TunerAnalyzer struct {
	mu         sync.Mutex
	sampleRate int
	buf        []float64
	filled     int
	fresh      bool // new samples since the last Analyze
}

func NewTunerAnalyzer(sampleRate int) *TunerAnalyzer {
	return &TunerAnalyzer{sampleRate: sampleRate, buf: make([]float64, tunerWindow)}
}

// Push appends samples, keeping only the latest tunerWindow.
func (t *TunerAnalyzer) Push(samples []float64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if len(samples) >= len(t.buf) {
		copy(t.buf, samples[len(samples)-len(t.buf):])
	} else {
		copy(t.buf, t.buf[len(samples):])
		copy(t.buf[len(t.buf)-len(samples):], samples)
	}
	t.filled = min(len(t.buf), t.filled+len(samples))
	t.fresh = true
}

// Analyze returns a reading of the current window, or ok=false when the
// window isn't full yet or nothing new arrived since the last call.
func (t *TunerAnalyzer) Analyze() (TunerResult, bool) {
	t.mu.Lock()
	if t.filled < len(t.buf) || !t.fresh {
		t.mu.Unlock()
		return TunerResult{}, false
	}
	t.fresh = false
	window := append([]float64(nil), t.buf...)
	t.mu.Unlock()

	var energy float64
	for _, s := range window {
		energy += s * s
	}
	freq, clarity := dsp.DetectPitch(window, t.sampleRate)
	return TunerResult{
		Mode:    "tuner",
		Freq:    math.Round(freq*1000) / 1000,
		Clarity: math.Round(clarity*1000) / 1000,
		Level:   math.Round(math.Sqrt(energy/float64(len(window)))*10000) / 10000,
	}, true
}
