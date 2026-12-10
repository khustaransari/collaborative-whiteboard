import { Pool } from 'pg';

export type Shape = { id: string; x: number; y: number; revision: number };
export type BoardState = { version: number; shapes: Shape[] };

export class BoardStore {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000 });
    this.pool.on('error', () => console.error('Idle PostgreSQL connection failed'));
  }

  async load(room: string, initial: BoardState): Promise<BoardState> {
    await this.pool.query(`
      WITH created AS (
        INSERT INTO board_heads (room, version, shapes) VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (room) DO NOTHING
        RETURNING room, version, shapes
      )
      INSERT INTO board_versions (room, version, shapes)
      SELECT room, version, shapes FROM created
    `, [room, initial.version, JSON.stringify(initial.shapes)]);
    const result = await this.pool.query<BoardState>(
      'SELECT version, shapes FROM board_heads WHERE room = $1', [room]);
    return result.rows[0]!;
  }

  async save(room: string, version: number, next: BoardState): Promise<boolean> {
    const result = await this.pool.query(`
      WITH updated AS (
        UPDATE board_heads SET version = $3, shapes = $4::jsonb
        WHERE room = $1 AND version = $2
        RETURNING room, version, shapes
      )
      INSERT INTO board_versions (room, version, shapes)
      SELECT room, version, shapes FROM updated
    `, [room, version, next.version, JSON.stringify(next.shapes)]);
    return result.rowCount === 1;
  }

  async history(room: string, version: number): Promise<BoardState | undefined> {
    const result = await this.pool.query<BoardState>(
      'SELECT version, shapes FROM board_versions WHERE room = $1 AND version = $2',
      [room, version]);
    return result.rows[0];
  }

  close() {
    return this.pool.end();
  }
}
