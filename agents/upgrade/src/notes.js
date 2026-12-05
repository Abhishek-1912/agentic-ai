// Facts about Spring Boot 4 the model may not know, from the official migration guides.
// Only the notes that match the failure are sent.
const NOTES = [
  { when: /mock\.mockito|MockBean|SpyBean/, text: '@MockBean and @SpyBean were removed. Use @MockitoBean and @MockitoSpyBean from org.springframework.test.context.bean.override.mockito.' },
  { when: /AutoConfigureMockMvc|MockMvc/, text: 'MockMvc in @SpringBootTest needs @AutoConfigureMockMvc from org.springframework.boot.webmvc.test.autoconfigure, with the spring-boot-starter-webmvc-test dependency in test scope.' },
  { when: /missing table|Flyway/i, text: 'Flyway migrations run only with the spring-boot-starter-flyway dependency; flyway-core alone is no longer configured.' },
  { when: /com\.fasterxml|ObjectMapper|JSON parse error/, text: 'Jackson 3 packages start with tools.jackson (annotations stay in com.fasterxml.jackson.annotation). Spring configures a tools.jackson.databind.json.JsonMapper bean.' },
  { when: /TestRestTemplate/, text: 'TestRestTemplate needs @AutoConfigureTestRestTemplate on the test class.' },
  { when: /h2-console|database console/i, text: 'The H2 console needs the spring-boot-h2console dependency.' },
];
const MOST = 3;

export const notesFor = (failureText) => NOTES.filter((note) => note.when.test(failureText)).slice(0, MOST).map((note) => `- ${note.text}`).join('\n');
