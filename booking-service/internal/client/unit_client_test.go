package client

import "testing"

func TestDriverDisplayName(t *testing.T) {
	cases := map[[2]string]string{
		{"Carlos Andrés", "Mena"}: "Carlos M.",
		{"ana", "álvarez"}:        "ana Á.",
		{"Luis", ""}:              "Luis",
		{"", "Pérez"}:             "Conductor",
	}
	for in, want := range cases {
		if got := DriverDisplayName(in[0], in[1]); got != want {
			t.Errorf("%v: got %q want %q", in, got, want)
		}
	}
}
