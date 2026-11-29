-- +goose Up
-- The child's learning companion follows them across devices (decisions.md #67).
ALTER TABLE students ADD COLUMN companion text CHECK (companion IN ('peach', 'puff', 'dew'));

-- +goose Down
ALTER TABLE students DROP COLUMN companion;
