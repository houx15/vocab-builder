package booktest

import (
	"fmt"
	"math/rand/v2"
	"testing"
)

func book(sizes ...int) []Unit {
	var us []Unit
	for i, n := range sizes {
		u := Unit{ID: fmt.Sprintf("u%d", i+1)}
		for j := 0; j < n; j++ {
			u.Words = append(u.Words, Word{ID: fmt.Sprintf("u%d-w%d", i+1, j+1), Text: fmt.Sprintf("word%d_%d", i+1, j+1)})
		}
		us = append(us, u)
	}
	return us
}

func perUnit(items []Item) map[string]int {
	m := map[string]int{}
	for _, it := range items {
		m[it.UnitID]++
	}
	return m
}

func TestSampleSpreadAndSize(t *testing.T) {
	// 三年级上册-like: 7 units, 114 words
	units := book(18, 17, 16, 17, 15, 16, 15)
	for _, size := range []int{30, 40, 50} {
		for seed := uint64(0); seed < 50; seed++ {
			items := Sample(units, size, rand.New(rand.NewPCG(seed, 1)))
			if len(items) != size {
				t.Fatalf("size %d: got %d", size, len(items))
			}
			ids := map[string]bool{}
			for _, it := range items {
				if ids[it.WordID] {
					t.Fatalf("duplicate %s", it.WordID)
				}
				ids[it.WordID] = true
			}
			pu := perUnit(items)
			if len(pu) != 7 {
				t.Fatalf("every unit should be covered: %v", pu)
			}
			lo, hi := size, 0
			for _, n := range pu {
				lo, hi = min(lo, n), max(hi, n)
			}
			if hi-lo > 2 {
				t.Fatalf("size %d not even: %v", size, pu)
			}
		}
	}
}

func TestSampleDedupAndSmallBooks(t *testing.T) {
	units := book(3, 3)
	units = append(units, Unit{ID: "rev", Words: []Word{{ID: "r1", Text: "Word1_1"}, {ID: "r2", Text: "new one"}}}) // revision repeats word1_1
	items := Sample(units, 30, rand.New(rand.NewPCG(1, 2)))
	if len(items) != 7 {
		t.Fatalf("all 7 distinct spellings expected, got %d: %v", len(items), items)
	}
	for _, it := range items {
		if it.WordID == "r1" {
			t.Fatal("repeated spelling must keep the earliest unit's entry")
		}
	}
	// fewer words than units: one word from as many units as words requested
	items = Sample(book(2, 2, 2, 2), 3, rand.New(rand.NewPCG(3, 4)))
	if pu := perUnit(items); len(items) != 3 || len(pu) != 3 {
		t.Fatalf("got %v", items)
	}
	if got := Sample(nil, 30, rand.New(rand.NewPCG(1, 1))); len(got) != 0 {
		t.Fatal("empty book")
	}
}

func TestSampleIsRandomButSeeded(t *testing.T) {
	units := book(20, 20)
	a := Sample(units, 30, rand.New(rand.NewPCG(7, 7)))
	b := Sample(units, 30, rand.New(rand.NewPCG(7, 7)))
	c := Sample(units, 30, rand.New(rand.NewPCG(8, 8)))
	if fmt.Sprint(a) != fmt.Sprint(b) {
		t.Fatal("same seed should give the same sample")
	}
	if fmt.Sprint(a) == fmt.Sprint(c) {
		t.Fatal("different seeds should differ")
	}
}
