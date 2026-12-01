package io.eregion;

import static org.assertj.core.api.Assertions.assertThat;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * On Supabase, the Data API roles anon and authenticated are granted every right on new tables in the public schema.
 * This sets up the same grants on a plain Postgres, migrates, and checks those roles end up with nothing.
 */
@Testcontainers(disabledWithoutDocker = true)
class SupabaseRolesMigrationTest {

	@Container
	static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:17-alpine").withDatabaseName("eregion");

	static JdbcClient jdbc;

	@BeforeAll
	static void migrateLikeSupabase() {
		DataSource dataSource = new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
		jdbc = JdbcClient.create(dataSource);
		jdbc.sql("CREATE ROLE anon NOLOGIN").update();
		jdbc.sql("CREATE ROLE authenticated NOLOGIN").update();
		jdbc.sql("GRANT USAGE ON SCHEMA public TO anon, authenticated").update();
		jdbc.sql("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated").update();
		jdbc.sql("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated").update();
		Flyway.configure().dataSource(dataSource).load().migrate();
	}

	private static int grantsToApiRoles() {
		return jdbc.sql("""
				SELECT count(*) FROM information_schema.role_table_grants
				WHERE grantee IN ('anon', 'authenticated') AND table_schema = 'public'
				""").query(Integer.class).single();
	}

	@Test
	void theDataApiRolesHaveNoRightOnAnyTable() {
		assertThat(jdbc.sql("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
				.query(Integer.class).single()).isGreaterThan(10);
		assertThat(grantsToApiRoles()).isZero();
	}

	@Test
	void norOnTablesMadeByLaterMigrations() {
		jdbc.sql("CREATE TABLE made_later (id bigserial PRIMARY KEY)").update();

		assertThat(grantsToApiRoles()).isZero();
		assertThat(jdbc.sql("SELECT has_sequence_privilege('anon', 'made_later_id_seq', 'USAGE')").query(Boolean.class).single()).isFalse();
	}
}
