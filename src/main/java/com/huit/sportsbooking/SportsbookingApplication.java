package com.huit.sportsbooking;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class SportsbookingApplication {

    public static void main(String[] args) {
        SpringApplication.run(SportsbookingApplication.class, args);
    }

}
