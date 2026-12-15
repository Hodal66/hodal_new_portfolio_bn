/**
 * Replaces all projects with the portfolio's built-in project list.
 * Usage: npm run db:seed   (DESTRUCTIVE: deletes existing projects first)
 */
import { db, pool, projects as projectsTable } from './db';
import { seedProjects as projects } from './db/seed-projects';

const seedData = async () => {
  try {
    await db.delete(projectsTable);
    console.log('Cleared existing projects.');

    await db.insert(projectsTable).values(projects as any);
    console.log(`Inserted ${projects.length} projects.`);

    console.log('Seed executed successfully!');
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('Error seeding data:', error);
    process.exit(1);
  }
};

seedData();
