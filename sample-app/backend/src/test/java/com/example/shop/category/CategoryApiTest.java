package com.example.shop.category;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class CategoryApiTest {

    @Autowired
    private MockMvc mvc;

    private ResultActions create(String body) throws Exception {
        return mvc.perform(post("/api/categories").contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    void emptyNameIsRejected() throws Exception {
        create("{\"name\":\"\"}").andExpect(status().isBadRequest());
    }

    @Test
    void missingNameIsRejected() throws Exception {
        create("{}").andExpect(status().isBadRequest());
    }

    @Test
    void sameNameInAnotherCaseOrWithSpacesIsRefused() throws Exception {
        create("{\"name\":\"Audio\"}").andExpect(status().isCreated());
        create("{\"name\":\"audio\"}").andExpect(status().isUnprocessableEntity());
        create("{\"name\":\"  Audio  \"}").andExpect(status().isUnprocessableEntity());
    }

    @Test
    void nameIsSavedWithoutSurroundingSpaces() throws Exception {
        create("{\"name\":\"  Cables \"}").andExpect(status().isCreated()).andExpect(jsonPath("$.name").value("Cables"));
    }
}
