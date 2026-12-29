// kobo-sync: one-tap upload of new Kobo highlights/notes to a Google
// Apps Script inbox. The device holds only an upload-only shared secret;
// no Notion token ever touches the Kobo. Your own tooling later moves rows from the
// Sheet inbox into Notion.
//
// Usage:
//
//	kobo-sync --config /mnt/onboard/.adds/kobo-sync/config.json
//	kobo-sync --config config.json --dry-run        # print payload, send nothing
//	kobo-sync --config config.json --baseline       # mark all current as sent
package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type Config struct {
	EndpointURL  string `json:"endpoint_url"`  // Apps Script web app /exec URL
	UploadSecret string `json:"upload_secret"` // upload-only shared secret
	DBPath       string `json:"db_path"`       // default /mnt/onboard/.kobo/KoboReader.sqlite
	StatePath    string `json:"state_path"`    // default alongside config: state.json
	DeviceName   string `json:"device_name"`
}

type Highlight struct {
	DedupeKey    string `json:"dedupe_key"`
	BookmarkID   string `json:"bookmark_id"`
	VolumeID     string `json:"volume_id"`
	BookTitle    string `json:"book_title"`
	Author       string `json:"author"`
	Chapter      string `json:"chapter,omitempty"`
	Text         string `json:"text"`
	Note         string `json:"note,omitempty"`
	Type         string `json:"type,omitempty"`
	DateCreated  string `json:"date_created,omitempty"`
	DateModified string `json:"date_modified,omitempty"`
}

type payload struct {
	Secret     string      `json:"secret"`
	Device     string      `json:"device"`
	SentAt     string      `json:"sent_at"`
	Highlights []Highlight `json:"highlights"`
}

type state struct {
	Sent map[string]string `json:"sent"` // dedupe_key -> RFC3339 time sent
}

func main() {
	configPath := flag.String("config", "", "path to config.json (required)")
	dryRun := flag.Bool("dry-run", false, "print payload JSON, send nothing, do not update state")
	markSent := flag.Bool("mark-sent", false, "with --dry-run: also record printed items as sent (test/baseline use)")
	baseline := flag.Bool("baseline", false, "mark all current highlights as sent without sending")
	retrySeconds := flag.Int("retry-seconds", 60, "retry POST for up to N seconds (Wi-Fi may still be connecting)")
	flag.Parse()

	if *configPath == "" {
		fmt.Fprintln(os.Stderr, "error: --config is required")
		os.Exit(2)
	}
	if err := run(*configPath, *dryRun, *markSent, *baseline, *retrySeconds); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run(configPath string, dryRun, markSent, baseline bool, retrySeconds int) error {
	cfg, err := loadConfig(configPath)
	if err != nil {
		return err
	}
	st, err := loadState(cfg.StatePath)
	if err != nil {
		return err
	}
	all, err := readHighlights(cfg.DBPath)
	if err != nil {
		return err
	}
	var fresh []Highlight
	for _, h := range all {
		if _, ok := st.Sent[h.DedupeKey]; !ok {
			fresh = append(fresh, h)
		}
	}
	sort.Slice(fresh, func(i, j int) bool {
		if fresh[i].DateCreated != fresh[j].DateCreated {
			return fresh[i].DateCreated < fresh[j].DateCreated
		}
		return fresh[i].BookmarkID < fresh[j].BookmarkID
	})

	if baseline {
		for _, h := range fresh {
			st.Sent[h.DedupeKey] = time.Now().UTC().Format(time.RFC3339)
		}
		if err := saveState(cfg.StatePath, st); err != nil {
			return err
		}
		fmt.Printf("baseline: marked %d existing highlights as sent, nothing uploaded\n", len(fresh))
		return nil
	}

	if dryRun {
		p := payload{Secret: "<redacted>", Device: cfg.DeviceName,
			SentAt: time.Now().UTC().Format(time.RFC3339), Highlights: fresh}
		if p.Highlights == nil {
			p.Highlights = []Highlight{}
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		enc.SetEscapeHTML(false)
		if err := enc.Encode(p); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "dry-run: %d new highlights (of %d total), nothing sent\n", len(fresh), len(all))
		if markSent {
			for _, h := range fresh {
				st.Sent[h.DedupeKey] = time.Now().UTC().Format(time.RFC3339)
			}
			return saveState(cfg.StatePath, st)
		}
		return nil
	}

	if len(fresh) == 0 {
		fmt.Printf("nothing new (%d highlights already sent)\n", len(all))
		return nil
	}
	if cfg.EndpointURL == "" || strings.Contains(cfg.EndpointURL, "REPLACE") {
		return fmt.Errorf("endpoint_url not configured in %s", configPath)
	}
	if cfg.UploadSecret == "" || strings.Contains(cfg.UploadSecret, "REPLACE") {
		return fmt.Errorf("upload_secret not configured in %s", configPath)
	}

	// Send in batches; mark sent only after each batch is acknowledged.
	const batchSize = 200
	sent := 0
	for i := 0; i < len(fresh); i += batchSize {
		end := i + batchSize
		if end > len(fresh) {
			end = len(fresh)
		}
		batch := fresh[i:end]
		if err := postBatch(cfg, batch, retrySeconds); err != nil {
			// Persist what succeeded so far before failing.
			_ = saveState(cfg.StatePath, st)
			return fmt.Errorf("batch at %d: %w (%d sent before failure)", i, err, sent)
		}
		for _, h := range batch {
			st.Sent[h.DedupeKey] = time.Now().UTC().Format(time.RFC3339)
		}
		sent += len(batch)
		if err := saveState(cfg.StatePath, st); err != nil {
			return err
		}
	}
	fmt.Printf("synced %d new highlights\n", sent)
	return nil
}

func loadConfig(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var cfg Config
	if err := json.Unmarshal(b, &cfg); err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}
	if cfg.DBPath == "" {
		cfg.DBPath = "/mnt/onboard/.kobo/KoboReader.sqlite"
	}
	if cfg.StatePath == "" {
		cfg.StatePath = filepath.Join(filepath.Dir(path), "state.json")
	}
	if cfg.DeviceName == "" {
		cfg.DeviceName = "Kobo Clara BW"
	}
	return &cfg, nil
}

func loadState(path string) (*state, error) {
	st := &state{Sent: map[string]string{}}
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return st, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, st); err != nil {
		return nil, fmt.Errorf("parse state %s (delete it to re-send everything): %w", path, err)
	}
	if st.Sent == nil {
		st.Sent = map[string]string{}
	}
	return st, nil
}

func saveState(path string, st *state) error {
	b, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// readHighlights opens KoboReader.sqlite read-only and returns highlight /
// note rows joined with book title/author and chapter title. Optional
// columns (Annotation, Type, Hidden) are detected so older/newer firmware
// schemas both work.
func readHighlights(dbPath string) ([]Highlight, error) {
	dsn := "file:" + dbPath + "?mode=ro&_pragma=busy_timeout(5000)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	cols, err := tableColumns(db, "Bookmark")
	if err != nil {
		return nil, err
	}
	opt := func(name, fallback string) string {
		if cols[name] {
			return "b." + name
		}
		return fallback
	}
	hiddenFilter := ""
	if cols["Hidden"] {
		hiddenFilter = "AND (b.Hidden IS NULL OR b.Hidden NOT IN ('true','1'))"
	}
	query := fmt.Sprintf(`
		SELECT b.BookmarkID, b.VolumeID, b.Text,
		       %s, %s, b.DateCreated, %s,
		       COALESCE(book.Title,''), COALESCE(book.Attribution,''),
		       COALESCE(chap.Title,'')
		FROM Bookmark b
		LEFT JOIN content book ON book.ContentID = b.VolumeID
		LEFT JOIN content chap ON chap.ContentID = b.ContentID
		WHERE b.Text IS NOT NULL AND TRIM(b.Text) <> '' %s`,
		opt("Annotation", "''"), opt("Type", "''"), opt("DateModified", "b.DateCreated"),
		hiddenFilter)

	rows, err := db.Query(query)
	if err != nil {
		return nil, fmt.Errorf("query Bookmark: %w", err)
	}
	defer rows.Close()

	var out []Highlight
	for rows.Next() {
		var h Highlight
		var note, typ, created, modified sql.NullString
		if err := rows.Scan(&h.BookmarkID, &h.VolumeID, &h.Text,
			&note, &typ, &created, &modified,
			&h.BookTitle, &h.Author, &h.Chapter); err != nil {
			return nil, err
		}
		h.Note, h.Type = note.String, typ.String
		h.DateCreated, h.DateModified = created.String, modified.String
		ver := h.DateModified
		if ver == "" {
			ver = h.DateCreated
		}
		h.DedupeKey = h.BookmarkID + "|" + ver
		out = append(out, h)
	}
	return out, rows.Err()
}

func tableColumns(db *sql.DB, table string) (map[string]bool, error) {
	rows, err := db.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols := map[string]bool{}
	for rows.Next() {
		var cid int
		var name, typ string
		var notNull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			return nil, err
		}
		cols[name] = true
	}
	if len(cols) == 0 {
		return nil, fmt.Errorf("table %s not found — is this a KoboReader.sqlite?", table)
	}
	return cols, rows.Err()
}

// postBatch POSTs one batch to the Apps Script web app. Apps Script
// answers a POST with a 302 redirect to script.googleusercontent.com;
// Go's default client follows it as a GET, which is how the doPost
// response body is retrieved. Success requires HTTP 200 AND a JSON
// body with ok:true (an HTML body means an auth/deploy error page).
func postBatch(cfg *Config, batch []Highlight, retrySeconds int) error {
	p := payload{Secret: cfg.UploadSecret, Device: cfg.DeviceName,
		SentAt: time.Now().UTC().Format(time.RFC3339), Highlights: batch}
	body, err := json.Marshal(p)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 30 * time.Second}
	deadline := time.Now().Add(time.Duration(retrySeconds) * time.Second)
	var lastErr error
	for attempt := 1; ; attempt++ {
		lastErr = postOnce(client, cfg.EndpointURL, body)
		if lastErr == nil {
			return nil
		}
		if time.Now().After(deadline) {
			return lastErr
		}
		fmt.Fprintf(os.Stderr, "attempt %d failed (%v), retrying…\n", attempt, lastErr)
		time.Sleep(5 * time.Second)
	}
}

func postOnce(client *http.Client, url string, body []byte) error {
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(respBody), 200))
	}
	var ack struct {
		OK    bool   `json:"ok"`
		Count int    `json:"count"`
		Error string `json:"error"`
	}
	if err := json.Unmarshal(respBody, &ack); err != nil {
		return fmt.Errorf("non-JSON response (Apps Script deploy/auth problem?): %s",
			truncate(string(respBody), 200))
	}
	if !ack.OK {
		return fmt.Errorf("inbox rejected batch: %s", ack.Error)
	}
	return nil
}

func truncate(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) > n {
		return s[:n] + "…"
	}
	return s
}
